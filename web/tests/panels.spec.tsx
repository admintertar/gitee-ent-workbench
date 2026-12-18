import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GiteeRepositoriesPage } from '../src/client/features/repositories/GiteeRepositoriesPage.tsx'
import { GiteeKnowledgePage } from '../src/client/features/knowledge/GiteeKnowledgePage.tsx'
import { GiteeBugsPage, GiteeRequirementsPage, GiteeTasksPage } from '../src/client/features/work-items/GiteeWorkItemsPage.tsx'
import { zh } from '../src/client/locales.ts'
import { WorkbenchPage } from '../src/client/features/overview/WorkbenchPage.tsx'
import { makeT, emptySessions } from './fixtures/bridge.ts'
import { createComposerStore } from './fixtures/composer.ts'

describe('gitee-ent-workbench / main panels', () => {
  it('marks the overview, repository and knowledge page headers for window dragging', async () => {
    const { store, bridge } = await createComposerStore()
    const t = makeT()
    const overviewProps = { store, bridge, t, renderFactorySlot: () => null } as Parameters<typeof WorkbenchPage>[0]
    const { container } = render(<>
      <WorkbenchPage {...overviewProps} />
      <GiteeRepositoriesPage store={store} bridge={bridge} t={t} />
      <GiteeKnowledgePage t={t} />
    </>)

    expect(screen.getByRole('heading', { name: 'Unified Platform' }).closest('header[data-window-drag]')).toBeTruthy()
    expect(screen.getByRole('heading', { name: zh.panelRepositories, level: 1 }).closest('header[data-window-drag]')).toBeTruthy()
    const knowledgeHeader = screen.getByRole('heading', { name: zh.panelKnowledge }).closest('main')?.firstElementChild
    expect(knowledgeHeader?.matches('header[data-window-drag][aria-hidden="true"]')).toBe(true)
    expect(container.querySelectorAll('[data-window-drag]')).toHaveLength(3)
  })

  it('keeps selected work-item context off the project overview', async () => {
    const { store, bridge } = await createComposerStore()
    store.setSelectedWorkItemId(45)
    const props = { store, bridge, t: makeT(), renderFactorySlot: () => null } as Parameters<typeof WorkbenchPage>[0]

    const { container } = render(<WorkbenchPage {...props} />)

    expect(await screen.findByRole('heading', { name: 'Unified Platform' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: '当前工作项上下文' })).toBeNull()
    expect(container.querySelector('pre')).toBeNull()
  })

  it.each([
    { Page: GiteeRequirementsPage, category: 'requirement', title: zh.filterRequirement },
    { Page: GiteeTasksPage, category: 'task', title: zh.filterTask },
    { Page: GiteeBugsPage, category: 'bug', title: zh.filterBug },
  ] as const)('marks the $category page header for window dragging', async ({ Page, category, title }) => {
    const { store, bridge } = await createComposerStore()
    const Inline = ({ children }: { readonly children: ReactNode }) => <>{children}</>
    const props = {
      store, bridge, category, t: makeT(),
      useSessions: () => emptySessions, useSessionStatus: () => new Map(),
      useDocumentPortal: () => Inline, SessionProvider: Inline, renderSlot: () => null, renderFactorySlot: () => null,
    } as Parameters<typeof GiteeTasksPage>[0]
    const { container } = render(<Page {...props} />)

    expect(screen.getByRole('heading', { name: title, level: 1 }).closest('header[data-window-drag]')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: zh.searchWorkItems }).closest('[data-window-drag]')).toBeNull()
    expect(container.querySelectorAll('[data-window-drag]')).toHaveLength(1)
  })
})
