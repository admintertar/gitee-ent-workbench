/** 启动状态恢复与 MCP 凭据保存后的引导衔接。 */
import { toWorkbenchFailure } from '../../api.ts'
import { readBinding } from '../../storage.ts'
import type { EnterpriseSummary, ProgramSummary } from '../../types.ts'
import type { WorkbenchBridge, WorkbenchSnapshot } from '../../workbenchStore.ts'
import type { ProjectSetupStore } from './projects.ts'

type SnapshotPatch = Partial<WorkbenchSnapshot> | ((previous: WorkbenchSnapshot) => WorkbenchSnapshot)

/** 项目动作通过现有接口注入，账号授权完成后可重新运行同一个恢复入口。 */
interface SetupStoreDependencies {
  readonly bridge: WorkbenchBridge
  readonly getSnapshot: () => WorkbenchSnapshot
  readonly patchState: (patch: SnapshotPatch) => void
  readonly isDisposed: () => boolean
  readonly syncBootingFrame: () => void
  readonly projects: Pick<ProjectSetupStore, 'openProjectData' | 'loadEnterprisesList' | 'loadProgramsList'>
}

/** 每次启动保留独立修订号，连续恢复请求只接收最新的 Host 状态响应。 */
export function createSetupStore({ bridge, getSnapshot, patchState, isDisposed, syncBootingFrame, projects }: SetupStoreDependencies) {
  let bootstrapRevision = 0
  const { openProjectData, loadEnterprisesList, loadProgramsList } = projects

  /** 根据 Host 授权、MCP 凭据和历史目录绑定，恢复项目或进入对应引导步骤。 */
  const bootstrap = async (): Promise<void> => {
    const revision = ++bootstrapRevision
    patchState({ phase: 'booting', error: undefined, recoveryError: undefined })
    syncBootingFrame()
    try {
      const status = await bridge.api.getStatus()
      if (isDisposed() || revision !== bootstrapRevision) return
      patchState({
        user: status.user,
        mcpTokenConfigured: status.mcpTokenConfigured,
        oauthClientIdHint: status.oauthClientId ?? undefined,
        oauthSecretConfigured: Boolean(status.oauthSecretConfigured),
        desktopHost: Boolean(status.desktop),
        oauthRedirectUri: status.oauthRedirectUri,
      })

      if (!status.connected) {
        patchState({ phase: 'oauth' })
        return
      }

      const recent = getSnapshot().persisted.recentProject
      if (recent !== undefined) {
        const enterprise: EnterpriseSummary = { id: recent.enterpriseId, name: recent.enterpriseName }
        const program: ProgramSummary = { id: recent.programId, name: recent.programName, raw: {} }
        patchState({ selectedEnterprise: enterprise, pendingProgram: program })

        if (!status.mcpTokenConfigured) {
          patchState({ mcpReturnTarget: 'recover', phase: 'mcp-token' })
          return
        }

        const binding = readBinding(getSnapshot().persisted, recent.enterpriseId, recent.programId)
        if (binding === undefined) {
          patchState({ phase: 'bind-directory' })
          return
        }

        await openProjectData(enterprise, program, binding, { mode: 'recover', initWorkspace: true })
        return
      }

      await loadEnterprisesList()
    } catch (err) {
      if (isDisposed() || revision !== bootstrapRevision) return
      const failure = toWorkbenchFailure(err)
      if (getSnapshot().persisted.recentProject !== undefined) {
        patchState({ recoveryError: failure, phase: 'recovery-error' })
      } else {
        patchState({ error: failure, phase: 'oauth' })
      }
    }
  }

  /** 保存令牌后继续原先的项目或恢复流程，保留各入口的成功返回值。 */
  const saveMcpToken = async (token: string): Promise<boolean> => {
    const trimmed = token.trim()
    if (!trimmed) {
      patchState({
        error: {
          status: 400,
          code: 'invalid-mcp-token',
          message: '请粘贴有效的 Gitee 企业 MCP 令牌。',
          kind: 'invalid-input',
        },
      })
      return false
    }
    patchState({ busyAction: 'save-mcp', error: undefined })
    try {
      const result = await bridge.api.saveMcpToken(trimmed)
      if (isDisposed()) return false
      patchState({ mcpTokenConfigured: result.configured })

      const active = getSnapshot().activeProject
      if (active !== undefined) {
        patchState({ busyAction: null })
        await openProjectData(
          active.enterprise,
          active.program,
          active.binding,
          { page: 1, mode: 'open' },
        )
        return true
      }

      const recent = getSnapshot().persisted.recentProject
      if (getSnapshot().mcpReturnTarget === 'recover' && recent !== undefined) {
        const enterprise: EnterpriseSummary = { id: recent.enterpriseId, name: recent.enterpriseName }
        const program: ProgramSummary = { id: recent.programId, name: recent.programName, raw: {} }
        const binding = readBinding(getSnapshot().persisted, enterprise.id, program.id)
        patchState({ selectedEnterprise: enterprise, pendingProgram: program })
        if (binding === undefined) {
          patchState({ phase: 'bind-directory', busyAction: null })
        } else {
          await openProjectData(enterprise, program, binding, { mode: 'recover', initWorkspace: true })
        }
        return true
      }

      const enterprise = getSnapshot().selectedEnterprise
      if (enterprise !== undefined) {
        await loadProgramsList(enterprise)
      } else {
        await loadEnterprisesList()
      }
      return true
    } catch (err) {
      if (isDisposed()) return false
      patchState({ error: toWorkbenchFailure(err), busyAction: null })
      return false
    }
  }

  return { bootstrap, saveMcpToken }
}
