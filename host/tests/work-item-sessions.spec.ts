import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import * as Host from '../src/index.ts'
import { workItemSessionKey } from '../src/work-item-sessions.ts'
import { boot, requestJson } from './fixtures/host.ts'
import { workItemReminderText } from './fixtures/work-item.ts'
import { deferred } from './fixtures/deferred.ts'

/** 模拟旧版本持久化时生成会话 ID 的两次哈希。 */
function createHashForLegacy(enterpriseId: number, programId: number, workItemId: number): string {
  const legacyKey = createHash('sha256')
    .update(`${enterpriseId}:${programId}:${String(workItemId)}`)
    .digest('hex')
  return createHash('sha256').update(legacyKey).digest('hex')
}

describe('Gitee Enterprise workbench Host', () => {
  it('expires abandoned inactive drafts on startup while preserving active bindings', async () => {
    const now = Date.now()
    const expiredDraft = {
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId: 'expired-draft',
      context: 'stale work-item context', active: false,
      updatedAt: new Date(now - Host.WORK_ITEM_DRAFT_TTL_MS - 1).toISOString(),
    }
    const oldDraftWithoutId = {
      enterpriseId: 11, programId: 22, workItemId: 46, sessionId: 'legacy-expired-draft',
      context: 'legacy stale context', active: false,
      updatedAt: new Date(now - Host.WORK_ITEM_DRAFT_TTL_MS - 1).toISOString(),
    }
    const activeBinding = {
      enterpriseId: 11, programId: 22, workItemId: 47, sessionId: 'active-binding',
      context: 'active work-item context', active: true,
      updatedAt: new Date(now - Host.WORK_ITEM_DRAFT_TTL_MS * 3).toISOString(),
    }
    const fixture = await boot(undefined, {}, {
      existingBindings: [
        [workItemSessionKey(11, 22, 45, expiredDraft.sessionId), expiredDraft],
        [workItemSessionKey(11, 22, 46), oldDraftWithoutId],
        [workItemSessionKey(11, 22, 47, activeBinding.sessionId), activeBinding],
      ],
    })
    try {
      expect(fixture.bindings.has(workItemSessionKey(11, 22, 45, expiredDraft.sessionId))).toBe(false)
      expect(fixture.bindings.has(workItemSessionKey(11, 22, 46))).toBe(false)
      expect(fixture.bindings.has(workItemSessionKey(11, 22, 47, activeBinding.sessionId))).toBe(true)
      expect(await workItemReminderText(fixture, expiredDraft.sessionId)).toBe('')
      expect(await workItemReminderText(fixture, activeBinding.sessionId)).toContain('active work-item context')
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('renews an inactive draft lease with the same draft ID and cleans an expired draft on listing', async () => {
    const now = Date.now()
    const stale = {
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId: 'renewed-draft', draftId: 'draft-id',
      context: 'renewable context', active: false,
      updatedAt: new Date(now - Host.WORK_ITEM_DRAFT_TTL_MS + 60_000).toISOString(),
    }
    const fixture = await boot(undefined, {}, {
      existingBindings: [[workItemSessionKey(11, 22, 45, stale.sessionId), stale]],
    })
    try {
      expect(await workItemReminderText(fixture, stale.sessionId)).toContain('renewable context')
      const renewed = await requestJson(`${fixture.origin}/gitee-ent-workbench/api/work-item-session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enterpriseId: 11, programId: 22, workItemId: 45, sessionId: stale.sessionId,
          draftId: stale.draftId, workspaceId: 'workspace-test', context: 'renewed context', activate: false,
        }),
      })
      expect(renewed.response.status).toBe(200)
      expect(await workItemReminderText(fixture, stale.sessionId)).toContain('renewed context')
      const current = fixture.bindings.get(workItemSessionKey(11, 22, 45, stale.sessionId)) as typeof stale
      expect(Date.parse(current.updatedAt)).toBeGreaterThan(Date.parse(stale.updatedAt))

      const nextExpired = { ...current, sessionId: 'list-expired', updatedAt: new Date(Date.now() - Host.WORK_ITEM_DRAFT_TTL_MS - 1).toISOString() }
      fixture.bindings.set(workItemSessionKey(11, 22, 45, nextExpired.sessionId), nextExpired)
      const listed = await requestJson<{ bindings: unknown[] }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22`,
      )
      expect(listed.value.bindings).toEqual([])
      expect(fixture.bindings.has(workItemSessionKey(11, 22, 45, nextExpired.sessionId))).toBe(false)
      expect(fixture.bindings.has(workItemSessionKey(11, 22, 45, stale.sessionId))).toBe(true)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('moves a reused blank session draft to the newly selected work item', async () => {
    const fixture = await boot()
    try {
      const endpoint = `${fixture.origin}/gitee-ent-workbench/api/work-item-session`
      const listUrl = `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22`
      const prepare = (workItemId: number, context: string) => requestJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enterpriseId: 11,
          programId: 22,
          workItemId,
          sessionId: 'gitee-workitem-reused-draft',
          workspaceId: 'workspace-test',
          context,
          activate: false,
        }),
      })

      await prepare(45, 'context for work item 45')
      await prepare(46, 'context for work item 46')
      expect(await workItemReminderText(fixture, 'gitee-workitem-reused-draft')).toContain('context for work item 46')

      const hidden = await requestJson<{ bindings: unknown[] }>(listUrl)
      expect(hidden.value.bindings).toEqual([])
      await requestJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enterpriseId: 11,
          programId: 22,
          workItemId: 46,
          sessionId: 'gitee-workitem-reused-draft',
          workspaceId: 'workspace-test',
          context: 'context for work item 46',
          activate: true,
        }),
      })
      const active = await requestJson<{ bindings: Array<{ workItemId: number; sessionId: string }> }>(listUrl)
      expect(active.value.bindings).toEqual([{ workItemId: 46, sessionId: 'gitee-workitem-reused-draft' }])
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('refreshes the same draft binding and discards only its current inactive version', async () => {
    const fixture = await boot()
    try {
      const endpoint = `${fixture.origin}/gitee-ent-workbench/api/work-item-session`
      const key = { enterpriseId: 11, programId: 22, workItemId: 45, sessionId: 'reused-session' }
      const post = (fields: Record<string, unknown>) => requestJson(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...key, workspaceId: 'workspace-test', ...fields }),
      })
      const discard = async (draftId: string, workItemId = key.workItemId) => {
        const result = await requestJson(endpoint, {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...key, workItemId, draftId }),
        })
        expect(result.response.status).toBe(200)
        expect(result.value).toEqual({ ok: true })
      }
      const prompt = () => workItemReminderText(fixture, key.sessionId)
      const summary = { ident: 'REQ-45', title: 'Updated title', category: 'requirement', typeLabel: '需求', stateName: '进行中' }
      const draft = { activate: false, draftId: 'draft-1', context: 'first context', summary: { ...summary, title: 'Original title' } }
      await post(draft)
      expect(await prompt()).toContain(JSON.stringify('first context'))
      await post({ ...draft, draftId: 'draft-2', context: 'second context', summary })
      await discard('draft-1')
      await discard('draft-2', 46)
      expect(await prompt()).toContain(JSON.stringify('second context'))
      await discard('draft-2')
      await discard('draft-2')
      expect(await prompt()).toBe('')

      await post(draft)
      await post({ ...draft, draftId: 'draft-3', context: 'third context', summary })
      await post({ activate: true, draftId: 'draft-3' })
      await post(draft)
      await discard('draft-3')
      expect(await prompt()).toContain(JSON.stringify('third context'))
      const listed = await requestJson<{ bindings: unknown[] }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22`,
      )
      expect(listed.value.bindings).toEqual([{ workItemId: key.workItemId, sessionId: key.sessionId, summary }])
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('persists work-item context with its session and lists project bindings', async () => {
    const fixture = await boot()
    try {
      const created = await requestJson<{ sessionId: string; existing: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/work-item-session`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            enterpriseId: 11,
            programId: 22,
            workItemId: 44,
            workspaceId: 'workspace-test',
            context: 'Gitee work item REQ-44: support OAuth login',
            summary: {
              ident: 'REQ-44',
              title: 'Support OAuth login',
              category: 'requirement',
              typeLabel: '需求',
              stateName: '进行中',
              assigneeName: 'Alice',
            },
          }),
        },
      )
      expect(created.response.status).toBe(200)
      expect(created.value.sessionId).toBe('session-test')

      const reused = await requestJson<{ sessionId: string; existing: boolean }>(
        `${fixture.origin}/gitee-ent-workbench/api/work-item-session`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ enterpriseId: 11, programId: 22, workItemId: 44, workspaceId: 'workspace-test', activate: false }),
        },
      )
      expect(reused.value).toEqual({ sessionId: 'session-test', existing: true })

      const listed = await requestJson<{ bindings: Array<{ workItemId: number; sessionId: string; summary?: unknown }> }>(
        `${fixture.origin}/gitee-ent-workbench/api/enterprises/11/work-item-sessions?program_id=22`,
      )
      expect(listed.response.status).toBe(200)
      expect(listed.value.bindings).toEqual([{
        workItemId: 44,
        sessionId: 'session-test',
        summary: {
          ident: 'REQ-44',
          title: 'Support OAuth login',
          category: 'requirement',
          typeLabel: '需求',
          stateName: '进行中',
          assigneeName: 'Alice',
        },
      }])
      expect(await workItemReminderText(fixture, 'session-test')).toContain('support OAuth login')
    } finally {
      await fixture.context.fiber.dispose()
    }
  })

  it('serializes legacy requests before session creation and reuses legacy records', async () => {
    const createGate = deferred<void>()
    let createCalls = 0
    const fixture = await boot(undefined, {}, {
      createSession: async request => {
        createCalls += 1
        await createGate.promise
        return { sessionId: request.sessionId ?? 'legacy-created-session' }
      },
    })
    try {
      const endpoint = `${fixture.origin}/gitee-ent-workbench/api/work-item-session`
      const post = () => requestJson<{ sessionId: string; existing: boolean }>(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enterpriseId: 11, programId: 22, workItemId: 77, workspaceId: 'workspace-test',
          context: 'legacy caller context', activate: true,
        }),
      })
      const first = post()
      await vi.waitFor(() => { expect(createCalls).toBe(1) })
      const second = post()
      await new Promise(resolve => setTimeout(resolve, 25))
      expect(createCalls).toBe(1)
      createGate.resolve()
      const results = await Promise.all([first, second])
      expect(results.map(result => result.value.sessionId)).toEqual(['gitee-workitem-' + createHashForLegacy(11, 22, 77), 'gitee-workitem-' + createHashForLegacy(11, 22, 77)])
      expect(createCalls).toBe(1)
      expect(fixture.bindings.size).toBe(1)

      const legacySessionId = 'legacy-existing-session'
      const legacyRecord = {
        enterpriseId: 11, programId: 22, workItemId: 78, sessionId: legacySessionId,
        context: 'existing legacy record', active: true, updatedAt: new Date().toISOString(),
      }
      const legacyKey = workItemSessionKey(11, 22, 78)
      fixture.bindings.set(legacyKey, legacyRecord)
      const reused = await requestJson<{ sessionId: string; existing: boolean }>(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enterpriseId: 11, programId: 22, workItemId: 78, workspaceId: 'workspace-test' }),
      })
      expect(reused.value).toEqual({ sessionId: legacySessionId, existing: true })
      expect(fixture.bindings.get(legacyKey)).toMatchObject({ sessionId: legacySessionId, active: true })
      expect(createCalls).toBe(1)
    } finally {
      await fixture.context.fiber.dispose()
    }
  })
})
