/** Plugin identity, configuration schema, and Host-wide constants. */
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import z from '@deepseek-ai/schemastery'

/** Cordis function-plugin name. */
export const name = 'gitee-ent-workbench'
/** Host services used by the routes and Gitee MCP Server registration. */
export const inject = ['webServer', 'credentials', 'mcpManager', 'storageDomain', 'sessionController', 'agents', 'sessionProjections', 'workspaceRegistry', 'tools', 'connection.authentication']

/** Workbench Host configuration. */
export interface Config {
  /** Legacy OAuth defaults imported into the shared Host credential on activation. */
  readonly oauthClientId: string
  /** Legacy OAuth defaults imported into the shared Host credential on activation. */
  readonly oauthClientSecret: string
  /** Legacy Desktop default imported into the shared Host credential on activation. */
  readonly desktopOAuthClientId: string
  /** Legacy Desktop default imported into the shared Host credential on activation. */
  readonly desktopOAuthClientSecret: string
  /** Fixed loopback port shared by local Web and Desktop OAuth callbacks. */
  readonly desktopOAuthCallbackPort: number
}

/** Runtime configuration for optional local OAuth credentials. */
export const Config: z<Partial<Config>, Config> = z.object({
  oauthClientId: z.string().default(''),
  oauthClientSecret: z.string().role('secret').default(''),
  desktopOAuthClientId: z.string().default(''),
  desktopOAuthClientSecret: z.string().role('secret').default(''),
  desktopOAuthCallbackPort: z.number().step(1).min(1024).max(65535).default(17878),
})

export const API_PREFIX = '/gitee-ent-workbench/api'
export const CALLBACK_PATH = '/gitee-ent-workbench/oauth/callback'
export const SESSION_COOKIE = 'gitee_ent_workbench_session'
export const STATE_COOKIE = 'gitee_ent_workbench_oauth_state'
export const GITEE_BASE = 'https://gitee.com'
export const USER_API_BASE = `${GITEE_BASE}/api/v5`
export const ENTERPRISE_API_BASE = 'https://api.gitee.com/enterprises'
export const MCP_SERVER_NAME = 'gitee-ent-workbench'

/** 同一 Host 中的 Web 和 Desktop 共用凭证库里的令牌与授权配置。 */
export const MCP_CREDENTIAL = credentialRef('GITEE_ENT_MCP_ACCESS_TOKEN')
export const OAUTH_CLIENT_CREDENTIAL = credentialRef('GITEE_ENT_WORKBENCH_OAUTH_CLIENT')
export const OAUTH_CLIENT_ID_ENV = 'GITEE_ENT_WORKBENCH_OAUTH_CLIENT_ID'
export const OAUTH_CLIENT_SECRET_ENV = 'GITEE_ENT_WORKBENCH_OAUTH_CLIENT_SECRET'
export const OAUTH_SESSION_CREDENTIAL = credentialRef('GITEE_ENT_WORKBENCH_OAUTH_SESSIONS')
export const OAUTH_SCOPE = 'user_info enterprises projects issues notes pull_requests'
export const FLOW_TTL_MS = 10 * 60_000
export const DEFAULT_OAUTH_TOKEN_TTL_MS = 24 * 60 * 60_000
export const WEB_SESSION_COOKIE_TTL_SECONDS = 365 * 24 * 60 * 60
/** Expired inactive composers must not leak work-item context into later blank-session use. */
export const WORK_ITEM_DRAFT_TTL_MS = 30 * 60_000
/** Expire orphaned drafts promptly while allowing active composers to renew their leases. */
export const WORK_ITEM_DRAFT_CLEANUP_INTERVAL_MS = 60_000
export const MAX_REQUEST_BYTES = 32 * 1024
export const REQUEST_TIMEOUT_MS = 15_000
export const USER_AGENT = 'gitee-ent-workbench/0.1'
export const MCP_USER_AGENT = 'mcp-gitee-ent workbench'
export const DESKTOP_COMPLETE_URI = 'dsh://open'
