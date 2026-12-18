/** Persist work-item session bindings and their versioned storage domain. */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

export const workItemSessionSummarySchema = z.object({
  ident: z.string(),
  title: z.string(),
  category: z.enum(['requirement', 'task', 'bug', 'other']),
  typeLabel: z.string(),
  stateName: z.string(),
  assigneeName: z.string().optional(),
})

const workItemSessionSchema = z.object({
  enterpriseId: z.number().int().positive(),
  programId: z.number().int().positive(),
  workItemId: z.union([z.number().int(), z.string()]),
  repositoryPaths: z.array(z.string().min(3).max(500)).optional(),
  sessionId: z.string().min(1),
  draftId: z.string().optional(),
  context: z.string().optional(),
  summary: workItemSessionSummarySchema.optional(),
  active: z.boolean().default(true),
  updatedAt: z.string().datetime(),
})

export type WorkItemSession = z.infer<typeof workItemSessionSchema>

export const workItemSessionDomain = defineDomain({
  name: 'gitee_workitem_sessions',
  version: 1,
  layout: 'per-record',
  tables: { bindings: domainTable<string, WorkItemSession>(workItemSessionSchema) },
})

export function workItemSessionKey(enterpriseId: number, programId: number, workItemId: number | string, sessionId = ''): string {
  return createHash('sha256')
    .update(`${enterpriseId}:${programId}:${String(workItemId)}${sessionId === '' ? '' : `:${sessionId}`}`)
    .digest('hex')
}
