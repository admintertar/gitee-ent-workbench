import type { ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import css from './GiteeWorkItemsPage.module.css'

function isHttpsUrl(value: string | undefined): value is string {
  if (value === undefined) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

const markdownComponents: Components = {
  img: ({ src, alt }: ComponentProps<'img'>) => {
    if (!isHttpsUrl(src)) return null
    return <img src={src} alt={alt ?? ''} loading="lazy" />
  },
}

export function WorkItemDescription({ value }: { readonly value: string }) {
  return <div className={css.descriptionMarkdown}>
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{value}</ReactMarkdown>
  </div>
}
