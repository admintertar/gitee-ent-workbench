import type { ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { GiteeTasksPage } from '../src/client/features/work-items/GiteeWorkItemsPage.tsx'
import { zh } from '../src/client/locales.ts'
import { WORK_ITEM_DRAFT_RENEW_INTERVAL_MS } from '../src/client/workbenchStore.ts'
import { makeT, emptySessions } from './fixtures/bridge.ts'
import { createComposerStore } from './fixtures/composer.ts'

describe('gitee-ent-workbench / work-item composer', () => {
  it('pre-binds a work-item composer before exposing it and activates after its first prompt', async () => {
    const { store, createBinding, discardDraft } = await createComposerStore()
    const controller = new AbortController()
    let resolvePrebind!: () => void
    const prebindGate = new Promise<void>(resolve => { resolvePrebind = resolve })
    createBinding.mockImplementationOnce(async input => {
      await prebindGate
      return { sessionId: input.sessionId, existing: false }
    })
    const exposeComposer = vi.fn((sessionId: SessionId) => sessionId)
    const created = store.createWorkItemComposerSession(45, controller.signal).then(exposeComposer)
    await vi.waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })
    expect(exposeComposer).not.toHaveBeenCalled()
    const binding = {
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId: 'session-new', workspaceId: 'ws-1',
      context: expect.stringContaining('TASK-45'),
    }
    expect(createBinding.mock.calls[0]?.[0]).toMatchObject({ ...binding, activate: false })

    resolvePrebind()
    const sessionId = await created
    expect(exposeComposer).toHaveBeenCalledWith('session-new')
    expect(store.getSnapshot().workItemSessions).toEqual({})
    await store.bindWorkItemSession(45, sessionId)
    expect(createBinding).toHaveBeenCalledTimes(2)
    expect(createBinding.mock.calls[1]?.[0]).toMatchObject({ ...binding, activate: true })
    expect(store.getSnapshot().workItemSessions['45']).toEqual([sessionId])
    controller.abort()
    expect(discardDraft).not.toHaveBeenCalled()
  })

  it('removes the pending composer binding when Host pre-binding fails', async () => {
    const { store, createBinding } = await createComposerStore()
    createBinding.mockRejectedValueOnce(new Error('Host pre-bind failed'))
    await expect(store.createWorkItemComposerSession(45)).rejects.toThrow('Host pre-bind failed')
    expect(store.getSnapshot().workItemSessions).toEqual({})
    await store.bindWorkItemSession(46, 'session-new' as SessionId)
    expect(createBinding.mock.calls.map(([input]) => input)).toMatchObject([
      { workItemId: 45, sessionId: 'session-new', activate: false },
      { workItemId: 46, sessionId: 'session-new', activate: true },
    ])
  })

  it('discards only the prepared draft when closing an unsent work-item composer', async () => {
    const { store, createBinding, discardDraft } = await createComposerStore()
    const controller = new AbortController()
    const sessionId = await store.createWorkItemComposerSession(45, controller.signal)
    const prepared = createBinding.mock.calls[0]?.[0]
    expect(prepared).toMatchObject({ activate: false, draftId: expect.stringMatching(/\S/) })
    expect(discardDraft).not.toHaveBeenCalled()
    controller.abort()
    await vi.waitFor(() => { expect(discardDraft).toHaveBeenCalledOnce() })
    expect(discardDraft.mock.calls[0]).toStrictEqual([{
      enterpriseId: 11, programId: 22, workItemId: 45, sessionId, draftId: prepared?.draftId,
    }])
    expect(store.getSnapshot().workItemSessions).toEqual({})
  })

  it('renews an open composer lease and stops renewal when the draft is discarded', async () => {
    vi.useFakeTimers()
    const { store, createBinding, discardDraft } = await createComposerStore()
    const controller = new AbortController()
    const sessionId = await store.createWorkItemComposerSession(45, controller.signal)
    const draftId = createBinding.mock.calls[0]?.[0].draftId

    await vi.advanceTimersByTimeAsync(WORK_ITEM_DRAFT_RENEW_INTERVAL_MS)
    expect(createBinding).toHaveBeenCalledTimes(2)
    expect(createBinding.mock.calls[1]?.[0]).toMatchObject({
      sessionId, draftId, workItemId: 45, activate: false,
    })

    controller.abort()
    await vi.waitFor(() => { expect(discardDraft).toHaveBeenCalledOnce() })
    await vi.advanceTimersByTimeAsync(WORK_ITEM_DRAFT_RENEW_INTERVAL_MS)
    expect(createBinding).toHaveBeenCalledTimes(2)
  })

  it('retries a failed activation and deduplicates concurrent activation attempts', async () => {
    const { store, bridge, release, createBinding, setPromptAttempted } = await createComposerStore()
    let activationAttempts = 0
    let releaseFirstAttempt!: () => void
    const firstAttempt = new Promise<void>(resolve => { releaseFirstAttempt = resolve })
    createBinding.mockImplementation(async input => {
      if (input.activate !== true) return { sessionId: input.sessionId, existing: false }
      activationAttempts += 1
      if (activationAttempts <= 2) {
        if (activationAttempts === 1) await firstAttempt
        throw new Error('temporary Host failure')
      }
      return { sessionId: input.sessionId, existing: true }
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const renderSlot = ((_slot: unknown, owner: { readonly onSent: (sessionId: SessionId) => void }) =>
      <button type="button" onClick={() => {
        setPromptAttempted(true)
        owner.onSent('session-new' as SessionId)
      }}>Send prompt</button>) as never
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    fireEvent.click(await panel.findByRole('button', { name: 'Send prompt' }))
    fireEvent.click(panel.getByRole('button', { name: 'Send prompt' }))
    await vi.waitFor(() => { expect(activationAttempts).toBe(1) })
    expect(createBinding).toHaveBeenCalledTimes(2)
    releaseFirstAttempt()
    await panel.findByRole('button', { name: '重试绑定 45 会话' })
    fireEvent.click(panel.getByRole('button', { name: zh.workItemCloseDetails }))
    await vi.waitFor(() => { expect(activationAttempts).toBe(2) })
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const reopenedPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const retry = await reopenedPanel.findByRole('button', { name: '重试绑定 45 会话' })
    fireEvent.click(retry)
    await vi.waitFor(() => { expect(bridge.openSession).toHaveBeenCalledOnce() })
    expect(activationAttempts).toBe(3)
    expect(store.getSnapshot().workItemSessions['45']).toEqual(['session-new'])
    expect(release).toHaveBeenCalledOnce()
    fireEvent.click(reopenedPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const currentPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    expect(currentPanel.queryByRole('button', { name: '重试绑定 45 会话' })).toBeNull()
  })

  it('admits a new composer after the gate timeout while retaining and finishing the old send', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const secondItem = {
      id: 46, ident: 'TASK-46', title: 'Second task', description: '',
      category: 'task' as const, typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
    }
    const { store, bridge, release, createBinding, setPromptAttempted, setInputPhase } = await createComposerStore({
      listIssues: async () => ({
        issues: [
          { id: 45, ident: 'TASK-45', title: 'First task', description: '', category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {} },
          secondItem,
        ],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
    })
    let connectionIndex = 0
    vi.mocked(bridge.connectWorkspace).mockImplementation(async () => (connectionIndex++ === 0 ? 'session-new' : 'session-second') as SessionId)
    const createSession = vi.fn(async (_workspaceId: WorkspaceId, sessionId: SessionId) => sessionId)
    Object.assign(bridge, { createSession })
    let completeActivation!: () => void
    const activationGate = new Promise<void>(resolve => { completeActivation = resolve })
    createBinding.mockImplementation(async input => {
      if (input.activate === true) {
        await activationGate
        return { sessionId: input.sessionId, existing: true }
      }
      return { sessionId: input.sessionId, existing: false }
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const renderSlot = ((_slot: unknown, owner: { readonly onSent: (sessionId: SessionId) => void }) =>
      <button type="button" onClick={() => owner.onSent('session-new' as SessionId)}>Send prompt</button>) as never
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const firstPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await firstPanel.findByRole('button', { name: 'Send prompt' })
    setInputPhase('sending', 'session-new' as SessionId)
    fireEvent.click(firstPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    expect(release).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole('button', { name: /TASK-46/ }))
    const secondPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await vi.advanceTimersByTimeAsync(10_000)
    await secondPanel.findByRole('button', { name: 'Send prompt' })
    expect(release).not.toHaveBeenCalled()
    expect(createSession).toHaveBeenCalledOnce()
    expect(createBinding.mock.calls.some(([input]) => input.workItemId === 46 && input.sessionId !== 'session-new' && input.activate === false)).toBe(true)

    setPromptAttempted(true, 'session-new' as SessionId)
    await vi.waitFor(() => {
      expect(createBinding.mock.calls.some(([input]) => input.sessionId === 'session-new' && input.activate === true)).toBe(true)
    })
    setInputPhase('plain', 'session-new' as SessionId)
    expect(release).not.toHaveBeenCalled()
    completeActivation()
    await vi.waitFor(() => { expect(release).toHaveBeenCalledOnce() })

    fireEvent.click(secondPanel.getByRole('button', { name: zh.workItemCloseDetails }))
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const thirdPanel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await thirdPanel.findByRole('button', { name: 'Send prompt' })
    expect(bridge.connectWorkspace).toHaveBeenCalledTimes(2)
    expect(createSession).toHaveBeenCalledOnce()
  })

  it('pre-binds a composer when details open and releases the unsent draft on close', async () => {
    const { store, bridge, release, createBinding, discardDraft } = await createComposerStore()
    vi.mocked(bridge.createWorkspace).mockClear()
    vi.mocked(bridge.connectWorkspace).mockClear()
    let finishPrebind!: () => void
    createBinding.mockReturnValueOnce(new Promise(resolve => {
      finishPrebind = () => resolve({ sessionId: 'session-new', existing: false })
    }))
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null,
      renderFactorySlot: name => name === 'conversation.content' ? <button>Send prompt</button> : null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    expect(createBinding).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    await waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()
    const prepared = createBinding.mock.calls[0]?.[0]
    expect(prepared).toMatchObject({ workItemId: 45, activate: false })
    expect(screen.queryByRole('button', { name: 'Send prompt' })).toBeNull()

    await act(async () => { finishPrebind() })
    expect(panel.getByRole('button', { name: 'Send prompt' })).toBeTruthy()
    fireEvent.click(panel.getByRole('button', { name: zh.workItemCloseDetails }))
    expect(release).toHaveBeenCalledOnce()
    expect(discardDraft).toHaveBeenCalledWith(expect.objectContaining({ draftId: prepared?.draftId, workItemId: 45 }))
    expect(createBinding).toHaveBeenCalledOnce()
  })

  it('does not start the previous item composer after an external work-item selection change', async () => {
    const { store, bridge, createBinding } = await createComposerStore()
    vi.mocked(bridge.createWorkspace).mockClear()
    vi.mocked(bridge.connectWorkspace).mockClear()
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))
    screen.getByRole('complementary', { name: zh.workItemDetails })
    await waitFor(() => { expect(createBinding).toHaveBeenCalledOnce() })

    act(() => { store.setSelectedWorkItemId(46) })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()
    expect(createBinding).toHaveBeenCalledOnce()
  })
})
