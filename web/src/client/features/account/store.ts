/** Gitee 账号授权、Desktop 授权轮询和账号退出生命周期。 */
import { toWorkbenchFailure } from '../../api.ts'
import type { WorkbenchBridge, WorkbenchSnapshot } from '../../workbenchStore.ts'

type SnapshotPatch = Partial<WorkbenchSnapshot> | ((previous: WorkbenchSnapshot) => WorkbenchSnapshot)

/** 通过共享快照更新界面，授权成功后由引导模块恢复当前项目。 */
interface AccountStoreDependencies {
  readonly bridge: WorkbenchBridge
  readonly getSnapshot: () => WorkbenchSnapshot
  readonly patchState: (patch: SnapshotPatch) => void
  readonly isDisposed: () => boolean
  readonly onAuthorized: () => Promise<void>
}

/** 读取 Web OAuth 返回标记后清理地址，避免刷新重复显示授权结果。 */
export function consumeOAuthQueryNotice(): 'success' | 'failed' | undefined {
  if (typeof window === 'undefined' || typeof window.location?.href !== 'string') return undefined
  const url = new URL(window.location.href)
  const flag = url.searchParams.get('gitee-ent-workbench')
  if (flag !== 'oauth-success' && flag !== 'oauth-failed') return undefined
  url.searchParams.delete('gitee-ent-workbench')
  const cleaned = `${url.pathname}${url.search}${url.hash}`
  window.history.replaceState({}, '', cleaned || '/')
  return flag === 'oauth-success' ? 'success' : 'failed'
}

/** 每个工作台实例持有自己的授权轮询计时器，并在卸载时停止。 */
export function createAccountStore({ bridge, getSnapshot, patchState, isDisposed, onAuthorized }: AccountStoreDependencies) {
  let oauthPollTimer: number | undefined

  const stopOAuthPoll = (): void => {
    if (oauthPollTimer !== undefined && typeof window !== 'undefined') {
      window.clearInterval(oauthPollTimer)
      oauthPollTimer = undefined
    }
  }

  /** Desktop 在系统浏览器完成授权，轮询 Host 状态后继续项目恢复。 */
  const pollOAuthStatus = (): void => {
    stopOAuthPoll()
    if (isDisposed() || typeof window === 'undefined') return
    const expiresAt = Date.now() + 10 * 60_000
    oauthPollTimer = window.setInterval(() => {
      if (isDisposed()) return
      if (Date.now() >= expiresAt) {
        stopOAuthPoll()
        patchState({ error: {
          status: 408,
          code: 'oauth-flow-expired',
          message: '授权流程已超时，请重新尝试。',
          kind: 'network',
        }, busyAction: null, oauthAuthorizationUrl: undefined })
        return
      }
      void bridge.api.getStatus().then(status => {
        if (isDisposed()) return
        if (status.oauthResult === 'failed') {
          stopOAuthPoll()
          patchState({ oauthNotice: 'failed', busyAction: null, oauthAuthorizationUrl: undefined })
          return
        }
        if (!status.connected) return
        stopOAuthPoll()
        patchState({ oauthNotice: 'success', oauthAuthorizationUrl: undefined })
        void onAuthorized()
      }).catch(() => undefined)
    }, 1000)
  }

  /** 先让 Host 保存和校验客户端配置，再打开 Web 或 Desktop 的授权地址。 */
  const startOAuth = async (clientId: string, clientSecret: string): Promise<void> => {
    const trimmedId = clientId.trim()
    if ((!trimmedId && !getSnapshot().oauthClientIdHint) || (!clientSecret && !getSnapshot().oauthSecretConfigured)) {
      patchState({
        error: {
          status: 400,
          code: 'invalid-oauth-client',
          message: '请填写完整的 OAuth Client ID 和 Client Secret。',
          kind: 'invalid-input',
        },
      })
      return
    }
    patchState({ busyAction: 'oauth-start', error: undefined, oauthNotice: undefined, oauthAuthorizationUrl: undefined })
    try {
      const result = await bridge.api.startOAuth({ clientId: trimmedId, clientSecret })
      if (isDisposed()) return
      if (result.desktop) {
        patchState({ oauthAuthorizationUrl: result.authorizationUrl })
      }
      if (bridge.navigateExternal) bridge.navigateExternal(result.authorizationUrl)
      else window.location.assign(result.authorizationUrl)
      if (result.desktop) pollOAuthStatus()
    } catch (err) {
      if (isDisposed()) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  /** 重开尚未结束的 Desktop 授权链接，沿用同一次 Host 授权流程。 */
  const reopenOAuthAuthorization = (): void => {
    const authorizationUrl = getSnapshot().oauthAuthorizationUrl
    if (authorizationUrl === undefined) return
    if (bridge.navigateExternal) bridge.navigateExternal(authorizationUrl)
    else window.location.assign(authorizationUrl)
  }

  /** Host 会话失效时仍清理本地项目状态，使界面回到授权步骤。 */
  const logout = async (): Promise<void> => {
    patchState({ busyAction: 'logout', error: undefined })
    try {
      await bridge.api.logout()
    } catch {
      // Host 会话可能已过期，继续在 finally 中清理界面状态。
    } finally {
      if (!isDisposed()) {
        patchState({
          user: null,
          activeProject: undefined,
          projectData: undefined,
          issuePage: undefined,
          selectedWorkItemId: undefined,
          phase: 'oauth',
          busyAction: null,
        })
      }
    }
  }

  /** 删除共享 MCP 凭据后只同步配置状态，由调用界面决定下一步导航。 */
  const deleteMcpToken = async (): Promise<void> => {
    patchState({ busyAction: 'delete-mcp', error: undefined })
    try {
      const result = await bridge.api.deleteMcpToken()
      if (isDisposed()) return
      patchState({ mcpTokenConfigured: result.configured, busyAction: null })
    } catch (err) {
      if (isDisposed()) return
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
    }
  }

  return {
    startOAuth,
    reopenOAuthAuthorization,
    logout,
    deleteMcpToken,
    dispose: stopOAuthPoll,
  }
}
