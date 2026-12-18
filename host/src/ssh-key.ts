/** Generate a Gitee key in DSH credentials and expose only its SSH signing capability. */

import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { createServer, type Socket } from 'node:net'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { credentialKey } from '@deepseek-ai/dsh-credentials'
import type { Context } from '@deepseek-ai/cordis'

const SSH_KEY_CREDENTIAL = credentialKey('gitee-ent-workbench', 'ssh-key')
const FAILURE = 5
const REQUEST_IDENTITIES = 11
const SIGN_REQUEST = 13
const IDENTITIES_ANSWER = 12
const SIGN_RESPONSE = 14
const MAX_MESSAGE_BYTES = 256 * 1024

export interface GiteeSshKey {
  readonly publicKey: string
  readonly privateKey: string
}

interface StoredSshKey extends GiteeSshKey {
  readonly version: 1
}

export function publicKeyFromRecord(value: unknown): string | undefined {
  if (!isRecord(value) || value.kind !== 'grant' || !isRecord(value.payload)) return undefined
  const payload = value.payload
  if (payload.version !== 1 || typeof payload.publicKey !== 'string') return undefined
  return /^ssh-ed25519 [A-Za-z0-9+/]+={0,3}(?:\s+[^\s]+)?$/u.test(payload.publicKey) ? payload.publicKey : undefined
}

export async function readGiteeSshKey(ctx: Pick<Context, 'credentials'>): Promise<GiteeSshKey | undefined> {
  return parseKey(await ctx.credentials.readRecord(SSH_KEY_CREDENTIAL))
}

export async function createGiteeSshKey(ctx: Pick<Context, 'credentials'>): Promise<GiteeSshKey> {
  let result: GiteeSshKey | undefined
  await ctx.credentials.modifyRecord(SSH_KEY_CREDENTIAL, async current => {
    const existing = parseKey(current)
    if (existing !== undefined) {
      result = existing
      return undefined
    }
    const pair = generateKeyPairSync('ed25519')
    const privateKey = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    const publicKey = toOpenSshEd25519(pair.publicKey.export({ format: 'der', type: 'spki' }))
    result = { publicKey, privateKey }
    return { kind: 'grant', payload: { version: 1, ...result } satisfies StoredSshKey }
  })
  if (result === undefined) result = await readGiteeSshKey(ctx)
  if (result === undefined) throw new Error('无法读取 Gitee SSH 密钥凭证。')
  return result
}

export async function createGiteeSshAgent(key: GiteeSshKey, dshHome = process.env.DSH_HOME): Promise<{
  readonly socketPath: string
  readonly close: () => Promise<void>
}> {
  if (process.platform === 'win32') throw new Error('当前平台暂不支持插件托管的 OpenSSH agent socket。')
  const home = dshHome?.trim() || join(homedir(), '.dsh')
  const parent = join(resolve(home), 'gitee-ent-workbench')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  await chmod(parent, 0o700)
  const directory = await mkdtemp(join(parent, '.agent-'))
  await chmod(directory, 0o700)
  let socketPath = join(directory, 'agent.sock')
  if (process.platform === 'darwin' && socketPath.length > 100) {
    const shortDirectory = await mkdtemp(join(tmpdir(), 'zw-ssh-'))
    await chmod(shortDirectory, 0o700)
    socketPath = join(shortDirectory, 'agent.sock')
  }
  const server = createServer(socket => handleConnection(socket, key))
  await new Promise<void>((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      server.removeListener('error', reject)
      resolvePromise()
    })
  })
  await chmod(socketPath, 0o600)
  return {
    socketPath,
    close: async () => {
      await new Promise<void>((resolvePromise, reject) => server.close(error => error ? reject(error) : resolvePromise()))
      const socketDirectory = dirname(socketPath)
      await Promise.all([
        rm(directory, { recursive: true, force: true }),
        ...(socketDirectory === directory ? [] : [rm(socketDirectory, { recursive: true, force: true })]),
      ])
    },
  }
}

function parseKey(value: unknown): GiteeSshKey | undefined {
  if (!isRecord(value) || value.kind !== 'grant' || !isRecord(value.payload)) return undefined
  const payload = value.payload
  if (payload.version !== 1 || typeof payload.publicKey !== 'string' || typeof payload.privateKey !== 'string'
    || publicKeyFromRecord(value) === undefined) return undefined
  try {
    const expectedBlob = toOpenSshEd25519(createPublicKey(createPrivateKey(payload.privateKey)).export({ format: 'der', type: 'spki' }))
    if (expectedBlob.split(/\s+/u)[1] !== payload.publicKey.split(/\s+/u)[1]) return undefined
  } catch {
    return undefined
  }
  return { publicKey: payload.publicKey, privateKey: payload.privateKey }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function toOpenSshEd25519(publicDer: Buffer): string {
  const rawKey = publicDer.subarray(publicDer.length - 32)
  const blob = Buffer.concat([sshString(Buffer.from('ssh-ed25519')), sshString(rawKey)])
  return 'ssh-ed25519 ' + blob.toString('base64') + ' gitee-ent-workbench'
}

function handleConnection(socket: Socket, key: GiteeSshKey): void {
  let input = Buffer.alloc(0)
  socket.on('data', chunk => {
    input = Buffer.concat([input, chunk])
    while (input.length >= 4) {
      const length = input.readUInt32BE(0)
      if (length < 1 || length > MAX_MESSAGE_BYTES) {
        socket.destroy()
        return
      }
      if (input.length < length + 4) return
      const message = input.subarray(4, length + 4)
      input = input.subarray(length + 4)
      handleMessage(socket, message, key)
    }
  })
}

function handleMessage(socket: Socket, message: Buffer, key: GiteeSshKey): void {
  try {
    if (message[0] === REQUEST_IDENTITIES) {
      const publicBlob = Buffer.from(key.publicKey.trim().split(/\s+/u)[1] ?? '', 'base64')
      if (publicBlob.length === 0) throw new Error('invalid key')
      writeMessage(socket, Buffer.concat([Buffer.from([IDENTITIES_ANSWER]), uint32(1), sshString(publicBlob), sshString(Buffer.from('Gitee repository key'))]))
      return
    }
    if (message[0] === SIGN_REQUEST) {
      const request = parseSignRequest(message.subarray(1))
      const identityBlob = Buffer.from(key.publicKey.trim().split(/\s+/u)[1] ?? '', 'base64')
      if (!request.keyBlob.equals(identityBlob)) throw new Error('requested key is not registered')
      const privateKey = createPrivateKey(key.privateKey)
      if (privateKey.asymmetricKeyType !== 'ed25519' || request.flags !== 0) throw new Error('unsupported signature request')
      const signature = sign(null, request.data, privateKey)
      const signatureBlob = Buffer.concat([sshString(Buffer.from('ssh-ed25519')), sshString(signature)])
      writeMessage(socket, Buffer.concat([Buffer.from([SIGN_RESPONSE]), sshString(signatureBlob)]))
      return
    }
    writeMessage(socket, Buffer.from([FAILURE]))
  } catch {
    writeMessage(socket, Buffer.from([FAILURE]))
  }
}

function parseSignRequest(message: Buffer): { readonly keyBlob: Buffer; readonly data: Buffer; readonly flags: number } {
  if (message.length < 8) throw new Error('invalid signature request')
  const keyLength = message.readUInt32BE(0)
  const dataLengthOffset = 4 + keyLength
  if (dataLengthOffset + 4 > message.length) throw new Error('invalid key blob')
  const dataLength = message.readUInt32BE(dataLengthOffset)
  const flagsOffset = dataLengthOffset + 4 + dataLength
  if (flagsOffset + 4 !== message.length) throw new Error('invalid request length')
  return {
    keyBlob: message.subarray(4, dataLengthOffset),
    data: message.subarray(dataLengthOffset + 4, flagsOffset),
    flags: message.readUInt32BE(flagsOffset),
  }
}

function uint32(value: number): Buffer {
  const buffer = Buffer.alloc(4)
  buffer.writeUInt32BE(value)
  return buffer
}

function sshString(value: Buffer): Buffer {
  return Buffer.concat([uint32(value.length), value])
}

function writeMessage(socket: Socket, body: Buffer): void {
  if (!socket.destroyed) socket.write(Buffer.concat([uint32(body.length), body]))
}
