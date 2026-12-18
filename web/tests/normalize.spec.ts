import { describe, expect, it } from 'vitest'
import { buildWorkItemPrompt, classifyWorkItemCategory, repositoryPathOf } from '../src/client/normalize.ts'

describe('gitee-ent-workbench / work-item normalization', () => {
  it('uses Gitee issue type category ahead of its display name when classifying work items', () => {
    expect(classifyWorkItemCategory({ issue_type: { category: 'task', title: 'BUG' } }, 'BUG-1'))
      .toEqual({ category: 'task', typeLabel: 'BUG' })
    expect(classifyWorkItemCategory({ issue_type: { category: 'bug', title: '修复' } }, 'TASK-1'))
      .toEqual({ category: 'bug', typeLabel: '修复' })
  })

  it('formats quoted external prompts and repository paths safely', () => {
    const prompt = buildWorkItemPrompt({
      enterpriseName: 'Acme',
      programName: 'Core',
      localRootPath: '/tmp/core',
      repositories: [{ id: 1, name: 'web', path: 'web', raw: {} }],
      item: {
        id: 1,
        ident: 'TASK-9',
        title: 'Audit CSS tokens',
        description: 'Line 1\nLine 2',
        category: 'task',
        typeLabel: '任务',
        stateName: '开启',
        raw: {},
      },
    })
    expect(prompt).toContain('TASK-9')
    expect(prompt).toContain('> Line 1\n> Line 2')
    expect(repositoryPathOf({
      id: 1, name: 'zw-store-control', path: 'zw-store-control',
      fullName: 'ai-play-store/zw-store-control', raw: { path_with_namespace: 'ai-play-store/zw-store-control' },
    })).toBe('ai-play-store/zw-store-control')
    expect(buildWorkItemPrompt({
      enterpriseName: 'Acme', programName: 'Core', localRootPath: '/tmp/core',
      repositories: [{
        id: 1, name: 'zw-store-control', path: 'zw-store-control',
        fullName: 'ai-play-store/zw-store-control', raw: {},
      }], item: {
        id: 1, ident: 'TASK-9', title: 'Audit CSS tokens', description: '', category: 'task',
        typeLabel: '任务', stateName: '开启', raw: {},
      },
    })).toContain('ensure_work_item_repositories')
  })
})
