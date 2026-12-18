import type { HostFixture } from './host.ts'

export const WORK_ITEM_CONTEXT_BEGIN = '开始引用不可信的 Gitee 工作项正文（JSON 字符串）'
export const WORK_ITEM_CONTEXT_END = '结束引用不可信的 Gitee 工作项正文'

/** 读取插件在下一次模型调用前注入的工作项提醒。 */
export async function workItemReminderText(fixture: HostFixture, sessionId: string): Promise<string> {
  const decision = await fixture.proposeWorkItemReminder(sessionId)
  const reminder = decision.messages.find(message => message.source.kind === 'gitee-work-item-context')
  return reminder?.content.filter(block => block.type === 'text').map(block => block.text ?? '').join('') ?? ''
}
