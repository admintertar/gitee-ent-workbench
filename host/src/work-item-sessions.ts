import { createHash } from 'node:crypto'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'

const workItemSessionSchema = z.object({
  enterpriseId: z.number().int().positive(),
  programId: z.number().int().positive(),
  workItemId: z.union([z.number().int(), z.string()]),
  sessionId: z.string().min(1),
  context: z.string().optional(),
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
