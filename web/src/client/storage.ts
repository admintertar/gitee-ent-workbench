/**
 * Non-sensitive browser persistence for recent project, directory bindings, and UI preferences.
 * Security boundary: OAuth Client ID/Secret, OAuth tokens, and MCP enterprise tokens are NEVER written here.
 */
import type { LocalProjectBinding, RecentProjectRef } from './types.ts'

const STORAGE_KEY = 'gitee-ent-workbench:state:v1'

export interface PersistedWorkbenchState {
  readonly recentProject?: RecentProjectRef
  readonly bindings: Readonly<Record<string, LocalProjectBinding>>
}

const EMPTY_STATE: PersistedWorkbenchState = { bindings: {} }

export function bindingKey(enterpriseId: number, programId: number): string {
  return `${enterpriseId}:${programId}`
}

export function loadPersistedState(): PersistedWorkbenchState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return EMPTY_STATE
    const parsed = JSON.parse(raw) as Partial<PersistedWorkbenchState> | null
    if (typeof parsed !== 'object' || parsed === null) return EMPTY_STATE
    if ('oauthClientId' in parsed) {
      delete parsed.oauthClientId
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
      } catch {
        // Keep valid workspace state available if storage cannot rewrite the legacy entry.
      }
    }
    return {
      ...(isValidRecentProject(parsed.recentProject) ? { recentProject: parsed.recentProject } : {}),
      bindings: isValidBindings(parsed.bindings) ? parsed.bindings : {},
    }
  } catch {
    return EMPTY_STATE
  }
}

export function savePersistedState(state: PersistedWorkbenchState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota or private-mode errors gracefully.
  }
}

export function readBinding(
  state: PersistedWorkbenchState,
  enterpriseId: number,
  programId: number,
): LocalProjectBinding | undefined {
  return state.bindings[bindingKey(enterpriseId, programId)]
}

export function upsertBinding(
  state: PersistedWorkbenchState,
  binding: LocalProjectBinding,
): PersistedWorkbenchState {
  const key = bindingKey(binding.enterpriseId, binding.programId)
  return {
    ...state,
    bindings: {
      ...state.bindings,
      [key]: binding,
    },
  }
}

function isValidRecentProject(value: unknown): value is RecentProjectRef {
  if (typeof value !== 'object' || value === null) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.enterpriseId === 'number' && Number.isSafeInteger(rec.enterpriseId) && rec.enterpriseId > 0
    && typeof rec.programId === 'number' && Number.isSafeInteger(rec.programId) && rec.programId > 0
    && typeof rec.enterpriseName === 'string'
    && typeof rec.programName === 'string'
  )
}

function isValidBindings(value: unknown): value is Readonly<Record<string, LocalProjectBinding>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  for (const entry of Object.values(value)) {
    if (typeof entry !== 'object' || entry === null) return false
    const rec = entry as Record<string, unknown>
    if (
      typeof rec.enterpriseId !== 'number'
      || typeof rec.programId !== 'number'
      || typeof rec.localRootPath !== 'string'
      || rec.localRootPath.trim().length === 0
    ) {
      return false
    }
  }
  return true
}
