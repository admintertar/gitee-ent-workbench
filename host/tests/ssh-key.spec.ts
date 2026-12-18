import { createPublicKey, verify } from 'node:crypto'
import { connect } from 'node:net'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGiteeSshAgent, createGiteeSshKey, publicKeyFromRecord, readGiteeSshKey } from '../src/ssh-key.ts'

const run = promisify(execFile)
const originalSshAuthSock = process.env.SSH_AUTH_SOCK
const directories: string[] = []

afterEach(async () => {
  vi.unstubAllEnvs()
  if (originalSshAuthSock === undefined) delete process.env.SSH_AUTH_SOCK
  else process.env.SSH_AUTH_SOCK = originalSshAuthSock
  await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true })))
})

function credentials() {
  const records = new Map<string, { readonly kind: 'grant'; readonly payload: unknown }>()
  const provider = {
    readRecord: async (key: string) => records.get(String(key)),
    modifyRecord: async (key: string, mutate: (current: typeof records extends Map<string, infer V> ? V | undefined : never) => Promise<typeof records extends Map<string, infer V> ? V | undefined : never>) => {
      const current = records.get(String(key))
      const next = await mutate(current)
      if (next !== undefined) records.set(String(key), next)
      return next ?? current
    },
  }
  return { provider, records, ctx: { credentials: provider } as never }
}

function sshString(value: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(value.length)
  return Buffer.concat([length, value])
}

function agentFrame(body: Buffer): Buffer {
  return Buffer.concat([sshString(body)])
}

async function requestAgent(path: string, body: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = connect(path)
    let input = Buffer.alloc(0)
    socket.once('error', reject)
    socket.on('data', chunk => {
      input = Buffer.concat([input, chunk])
      if (input.length < 4) return
      const size = input.readUInt32BE(0)
      if (input.length < size + 4) return
      socket.end()
      resolve(input.subarray(4, size + 4))
    })
    socket.once('connect', () => socket.write(body))
  })
}

describe('Host-managed Gitee SSH key', () => {
  it('generates and persists one Ed25519 pair without returning its private half from the public view', async () => {
    const store = credentials()
    const generated = await createGiteeSshKey(store.ctx)
    const record = store.records.get('gitee-ent-workbench/ssh-key')

    expect(generated.publicKey).toMatch(/^ssh-ed25519 /u)
    expect(publicKeyFromRecord(record)).toBe(generated.publicKey)
    expect(await readGiteeSshKey(store.ctx)).toEqual(generated)
    expect(JSON.stringify({ publicKey: publicKeyFromRecord(record) })).not.toContain('PRIVATE KEY')
    expect(await createGiteeSshKey(store.ctx)).toEqual(generated)
  })

  it.skipIf(process.platform === 'win32')('answers OpenSSH identity and signing requests through a private socket', async () => {
    const store = credentials()
    const key = await createGiteeSshKey(store.ctx)
    const directory = await mkdtemp(join(tmpdir(), 'gitee ssh agent-'))
    directories.push(directory)
    const agent = await createGiteeSshAgent(key, directory)
    try {
      vi.stubEnv('SSH_AUTH_SOCK', agent.socketPath)
      const identities = await run('ssh-add', ['-L'], { env: process.env, timeout: 5000 })
      expect(identities.stdout.trim().split(/\s+/u).slice(0, 2).join(' ')).toBe(key.publicKey.split(/\s+/u).slice(0, 2).join(' '))

      const identityReply = await requestAgent(agent.socketPath, agentFrame(Buffer.from([11])))
      expect(identityReply[0]).toBe(12)
      const blobLength = identityReply.readUInt32BE(5)
      const keyBlob = identityReply.subarray(9, 9 + blobLength)
      const data = Buffer.from('gitee-agent-signature-fixture')
      const signRequest = Buffer.concat([Buffer.from([13]), sshString(keyBlob), sshString(data), Buffer.alloc(4)])
      const signed = await requestAgent(agent.socketPath, agentFrame(signRequest))
      expect(signed[0]).toBe(14)
      let offset = 1
      const signatureLength = signed.readUInt32BE(offset)
      offset += 4
      const signatureBlob = signed.subarray(offset, offset + signatureLength)
      offset = 0
      const algorithmLength = signatureBlob.readUInt32BE(offset)
      offset += 4
      const algorithm = signatureBlob.subarray(offset, offset + algorithmLength).toString()
      offset += algorithmLength
      const rawSignatureLength = signatureBlob.readUInt32BE(offset)
      offset += 4
      const rawSignature = signatureBlob.subarray(offset, offset + rawSignatureLength)
      expect(algorithm).toBe('ssh-ed25519')
      expect(verify(null, data, createPublicKey(key.privateKey), rawSignature)).toBe(true)
    } finally {
      await agent.close()
    }
  })
})
