/** 每次授权单独保存回调地址和返回来源，供浏览器返回时校验。 */
export interface OAuthFlow {
  readonly state: string
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly returnOrigin: string
  readonly expiresAt: number
  readonly desktop: boolean
}

export interface WorkbenchUser {
  readonly id: number | string
  readonly login: string
  readonly name: string | null
  readonly avatarUrl: string | null
}

/** Desktop 通过 Host 认证恢复会话，Web 则通过浏览器 cookie 定位会话。 */
export interface OAuthSession {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly user: WorkbenchUser
  readonly expiresAt: number
  readonly expiresInMs?: number
  readonly issuedAt?: number
  readonly desktop?: boolean
}

/** Host-managed OAuth client values, shared between Web and Desktop instances. */
export interface OAuthClientCredentials {
  readonly version: 1
  readonly clientId?: string
  readonly clientSecret?: string
}

/** 兼容未配置或旧格式的凭据记录，允许启动流程继续导入配置。 */
export function parseOAuthClientCredentials(value: string | undefined): OAuthClientCredentials {
  if (value === undefined) return { version: 1 }
  try {
    const parsed = JSON.parse(value) as Partial<OAuthClientCredentials>
    if (parsed.version !== 1) return { version: 1 }
    return {
      version: 1,
      ...(typeof parsed.clientId === 'string' && parsed.clientId.trim() ? { clientId: parsed.clientId.trim() } : {}),
      ...(typeof parsed.clientSecret === 'string' && parsed.clientSecret ? { clientSecret: parsed.clientSecret } : {}),
    }
  } catch {
    return { version: 1 }
  }
}

/** Versioned session credential payload retained across Host restarts. */
export interface PersistedOAuthSessions {
  readonly version: 1
  readonly sessions: Array<{ readonly id: string; readonly session: OAuthSession }>
}
