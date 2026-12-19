/** 兼容旧环境变量和插件配置，并统一导入 Host OAuth 凭据。 */
import type { Context } from '@deepseek-ai/cordis'
import { OAUTH_CLIENT_CREDENTIAL, OAUTH_CLIENT_ID_ENV, OAUTH_CLIENT_SECRET_ENV } from '../config.ts'
import type { Config } from '../config.ts'
import { parseOAuthClientCredentials } from './types.ts'

/** 判断当前 Host 是否为 Desktop 子进程，以便优先读取旧 Desktop 配置。 */
export function isDesktopHost(): boolean {
  return process.env.ELECTRON_RUN_AS_NODE === '1'
    && /dsh-desktop-host[\\/]lib[\\/]index\.js$/u.test(process.argv[1] ?? '')
}

/** 按兼容优先级读取旧配置，并将有效 OAuth Client 迁移到共享凭据。 */
export async function importOAuthClientCredentials(ctx: Context, config: Config, desktopHost: boolean): Promise<void> {
  const stored = await ctx.credentials.resolve(OAUTH_CLIENT_CREDENTIAL)
  const saved = parseOAuthClientCredentials(stored?.value)
  const legacyClientIds = desktopHost
    ? [
      process.env.GITEE_ENT_WORKBENCH_DESKTOP_OAUTH_CLIENT_ID,
      config.desktopOAuthClientId,
      process.env[OAUTH_CLIENT_ID_ENV],
      config.oauthClientId,
    ]
    : [process.env[OAUTH_CLIENT_ID_ENV], config.oauthClientId]
  const legacyClientSecrets = desktopHost
    ? [
      process.env.GITEE_ENT_WORKBENCH_DESKTOP_OAUTH_CLIENT_SECRET,
      config.desktopOAuthClientSecret,
      process.env[OAUTH_CLIENT_SECRET_ENV],
      config.oauthClientSecret,
    ]
    : [process.env[OAUTH_CLIENT_SECRET_ENV], config.oauthClientSecret]
  const clientId = [saved.clientId, ...legacyClientIds]
    .find(value => value !== undefined && value.trim().length > 0)?.trim()
  const clientSecret = [saved.clientSecret, ...legacyClientSecrets]
    .find(value => value !== undefined && value.length > 0)

  // 无旧值时不创建空凭据，保留原有 Host 凭据库状态。
  if (clientId === undefined && clientSecret === undefined) return
  const migrated: ReturnType<typeof parseOAuthClientCredentials> = {
    version: 1,
    ...(clientId === undefined ? {} : { clientId }),
    ...(clientSecret === undefined ? {} : { clientSecret }),
  }
  if (saved.clientId !== clientId || saved.clientSecret !== clientSecret) {
    await ctx.credentials.set(OAUTH_CLIENT_CREDENTIAL, JSON.stringify(migrated))
  }
}
