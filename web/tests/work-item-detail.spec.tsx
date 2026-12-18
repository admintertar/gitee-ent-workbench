import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { GiteeTasksPage } from '../src/client/features/work-items/GiteeWorkItemsPage.tsx'
import { zh } from '../src/client/locales.ts'
import type { WorkbenchBridge } from '../src/client/workbenchStore.ts'
import { makeT, emptySessions } from './fixtures/bridge.ts'
import { createComposerStore } from './fixtures/composer.ts'

const workItemsCss = readFileSync(resolve(import.meta.dirname, '../src/client/features/work-items/GiteeWorkItemsPage.module.css'), 'utf8')

describe('gitee-ent-workbench / work-item detail', () => {
  it('reveals detail scrollbars after pointer or scroll activity and lets description scrolling hand off', () => {
    expect(workItemsCss).toContain('.detailPanel:not(.detailScrollbarsVisible)')
    expect(workItemsCss).toContain('transition: --dsh-scrollbar-thumb 100ms linear')
    expect(workItemsCss).toContain('overscroll-behavior-y: auto')
    expect(workItemsCss).toContain('.detailSplitDragging .detailSplitter::after')
  })

  it('loads work-item detail sections only when opened and reuses loaded sections', async () => {
    const detailRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetail']>().mockResolvedValue({
      detail: { id: 45, title: 'Lazy detail' }, children: [], childrenCount: 0,
    })
    const sectionRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetailSection']>().mockResolvedValue({ data: [{ id: 77, title: 'Related' }] })
    const { store, bridge } = await createComposerStore({ getWorkItemDetail: detailRequest, getWorkItemDetailSection: sectionRequest })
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
    await waitFor(() => { expect(store.getSnapshot().workItemDetailLoading).toBe(false) })
    expect(detailRequest).toHaveBeenCalledOnce()
    expect(sectionRequest).not.toHaveBeenCalled()
    expect(bridge.createWorkspace).toHaveBeenCalledOnce()
    expect(bridge.connectWorkspace).toHaveBeenCalledOnce()

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabRelated }))
    await waitFor(() => { expect(sectionRequest).toHaveBeenCalledOnce() })
    expect(sectionRequest).toHaveBeenCalledWith(11, 45, 'related')
    expect(panel.getByText('Related')).toBeTruthy()

    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabDetails }))
    fireEvent.click(panel.getByRole('button', { name: zh.workItemTabRelated }))
    expect(sectionRequest).toHaveBeenCalledOnce()
  })

  it('shows the root-level Gitee description when the issue list has no description', async () => {
    const detail = { description: '这里是测试工作项的正文，用来测试我们的插件的信息' }
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Detail body regression', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail, children: [], childrenCount: 0 }),
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const body = detail.description?.trim() || detail.body
    expect(await panel.findByText(body!)).toBeTruthy()
    expect(panel.queryByText(zh.workItemNoDescription)).toBeNull()
  })

  it('combines planned start and end dates into one detail field', async () => {
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Planned dates', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail: {
        plan_started_at: '2025-07-01', deadline: '2025-07-08',
      }, children: [], childrenCount: 0 }),
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const startDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date('2025-07-01'))
    const endDate = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date('2025-07-08'))
    expect(await panel.findByText(`${startDate} – ${endDate}`)).toBeTruthy()
    expect(panel.queryByText(zh.workItemPlanStart)).toBeNull()
    expect(panel.queryByText(zh.workItemDeadline)).toBeNull()

    const splitter = panel.getByRole('separator', { name: zh.workItemResizeDetailSections })
    const split = splitter.parentElement
    expect(split).not.toBeNull()
    Object.defineProperty(split!, 'clientHeight', { configurable: true, value: 500 })
    expect(splitter.getAttribute('aria-orientation')).toBe('horizontal')
    fireEvent.keyDown(splitter, { key: 'ArrowDown' })
    expect(splitter.getAttribute('aria-valuenow')).toBe('53')
  })

  it('extracts adjacent Gitee Markdown images and provides image preview controls', async () => {
    const firstImage = 'https://foruda.gitee.com/images/1755598884677938572/69eddddc_16037135.png'
    const secondImage = 'https://foruda.gitee.com/images/1755598906483594261/678a020f_16037135.png'
    const description = '# Description\n\nHere is text before ![first](' + firstImage + ')![second](' + secondImage + ') and after\n\n**Bold text**\n\n| Screenshot |\n| --- |\n| ![table image](' + secondImage + ') |\n\n![unsafe](http://unsafe.example/image.png)\n\n    ![code](' + firstImage + ')'
    const { store, bridge } = await createComposerStore({
      listIssues: async () => ({
        issues: [{
          id: 45, ident: 'TASK-45', title: 'Markdown description', description: '',
          category: 'task', typeLabel: '任务', stateName: '进行中', labels: [], raw: {},
        }],
        page: 1, perPage: 20, hasMore: false, loadedAt: '', cached: false,
      }),
      getWorkItemDetail: async () => ({ detail: { description }, children: [], childrenCount: 0 }),
    })
    const Inline = ({ children }: { children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category: 'task', t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline,
      renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    render(<GiteeTasksPage {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: /TASK-45/ }))

    const panel = within(screen.getByRole('complementary', { name: zh.workItemDetails }))
    const imageField = within(await panel.findByRole('region', { name: zh.workItemImages }))
    const images = await imageField.findAllByRole('img')
    expect(images).toHaveLength(3)
    expect(images.map(image => image.getAttribute('src'))).toEqual([firstImage, secondImage, secondImage])
    expect(images.map(image => image.getAttribute('loading'))).toEqual(['lazy', 'lazy', 'lazy'])
    expect(panel.getByText(/Here is text before first second and after/)).toBeTruthy()
    expect(panel.getByText('Bold text')).toBeTruthy()
    expect(panel.queryByText(/unsafe\.example/)).toBeNull()
    expect(panel.getByText('![code](' + firstImage + ')')).toBeTruthy()

    const thumbnails = imageField.getAllByRole('button')
    fireEvent.click(thumbnails[0]!)
    const preview = within(screen.getByRole('dialog', { name: 'first' }))
    expect(preview.getByRole('img', { name: 'first' }).getAttribute('src')).toBe(firstImage)

    const previous = preview.getByRole('button', { name: zh.workItemImagePrevious })
    const next = preview.getByRole('button', { name: zh.workItemImageNext })
    expect(previous.hasAttribute('disabled')).toBe(true)
    fireEvent.click(preview.getByRole('button', { name: zh.workItemImageZoomIn }))
    expect(preview.getByText('125%')).toBeTruthy()
    fireEvent.click(preview.getByRole('button', { name: zh.workItemImageRotate }))
    expect(preview.getByRole('img', { name: 'first' }).getAttribute('style')).toContain('90deg')
    fireEvent.click(next)
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('src')).toBe(secondImage)
    expect(previous.hasAttribute('disabled')).toBe(false)
    expect(preview.getByText('100%')).toBeTruthy()
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('style')).toContain('0deg')

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(preview.getByRole('img', { name: 'table image' }).getAttribute('src')).toBe(secondImage)
    expect(preview.getByRole('button', { name: zh.workItemImageNext }).hasAttribute('disabled')).toBe(true)
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(preview.getByRole('img', { name: 'table image' }).getAttribute('src')).toBe(secondImage)
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    fireEvent.keyDown(window, { key: '+' })
    expect(preview.getByText('125%')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'r' })
    expect(preview.getByRole('img', { name: 'second' }).getAttribute('style')).toContain('90deg')
    fireEvent.keyDown(window, { key: '0' })
    expect(preview.getByText('100%')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps section loading settled when the core detail request fails', async () => {
    const detailRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetail']>().mockRejectedValue(new Error('Core detail unavailable'))
    const sectionRequest = vi.fn<WorkbenchBridge['api']['getWorkItemDetailSection']>()
    const { store } = await createComposerStore({ getWorkItemDetail: detailRequest, getWorkItemDetailSection: sectionRequest })

    store.setSelectedWorkItemId(45)
    await expect(store.loadWorkItemDetailSection('related')).resolves.toBeUndefined()
    await vi.waitFor(() => { expect(store.getSnapshot().workItemDetailError?.message).toBe('Core detail unavailable') })
    expect(sectionRequest).not.toHaveBeenCalled()
  })
})
