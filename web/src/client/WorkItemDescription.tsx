import { useEffect, useMemo, useState } from 'react'
import type { ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import css from './GiteeWorkItemsPage.module.css'

interface MarkdownImage {
  readonly url: string
  readonly alt: string
}

interface MarkdownImageNode {
  readonly type?: string
  readonly url?: string
  readonly alt?: string | null
  readonly position?: {
    readonly start?: { readonly offset?: number }
    readonly end?: { readonly offset?: number }
  }
  readonly children?: readonly MarkdownImageNode[]
}

const markdownParser = unified().use(remarkParse).use(remarkGfm)

function isHttpsUrl(value: string | undefined): value is string {
  if (value === undefined) return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function collectMarkdownImages(node: MarkdownImageNode, images: MarkdownImage[], ranges: Array<readonly [number, number, string]>) {
  if (node.type === 'image') {
    const start = node.position?.start?.offset
    const end = node.position?.end?.offset
    if (typeof start === 'number' && typeof end === 'number') {
      const alt = node.alt ?? ''
      if (isHttpsUrl(node.url)) images.push({ url: node.url, alt })
      ranges.push([start, end, node.alt ?? ''])
    }
  }
  for (const child of node.children ?? []) collectMarkdownImages(child, images, ranges)
}

function extractImages(value: string): { readonly text: string; readonly images: readonly MarkdownImage[] } {
  const tree = markdownParser.parse(value) as unknown as MarkdownImageNode
  const images: MarkdownImage[] = []
  const ranges: Array<readonly [number, number, string]> = []
  collectMarkdownImages(tree, images, ranges)
  let text = value
  for (const [start, end, alt] of ranges.sort((left, right) => right[0] - left[0])) {
    text = text.slice(0, start) + (alt.length > 0 ? ' ' + alt + ' ' : '') + text.slice(end)
  }
  return { text: text.replace(/[ \t]+\n/g, '\n').trim(), images }
}

const markdownComponents: Components = {
  img: ({ src, alt }: ComponentProps<'img'>) => {
    if (!isHttpsUrl(src)) return null
    return <img src={src} alt={alt ?? ''} loading="lazy" />
  },
}

export function WorkItemDescription({ value, imageLabel, descriptionLabel, emptyLabel, closeLabel }: {
  readonly value: string
  readonly imageLabel: string
  readonly descriptionLabel: string
  readonly emptyLabel: string
  readonly closeLabel: string
}) {
  const { text, images } = useMemo(() => extractImages(value), [value])
  const [preview, setPreview] = useState<MarkdownImage>()

  useEffect(() => {
    if (preview === undefined) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(undefined)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [preview])

  return <>
    {images.length > 0 ? <section className={css.descriptionImages} aria-label={imageLabel}>
      <h3>{imageLabel}</h3>
      <div className={css.descriptionImageList}>
        {images.map((image, index) => <button key={image.url + '-' + index} type="button"
          className={css.descriptionImageButton} aria-label={image.alt || imageLabel}
          onClick={() => { setPreview(image) }}>
          <img src={image.url} alt={image.alt} loading="lazy" />
        </button>)}
      </div>
    </section> : null}
    <section className={css.descriptionText}>
      <h3>{descriptionLabel}</h3>
      <div className={css.descriptionMarkdown}>
        {text.length > 0 ? <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{text}</ReactMarkdown>
          : images.length === 0 ? <p>{emptyLabel}</p> : null}
      </div>
    </section>
    {preview !== undefined ? <div className={css.imagePreview} role="dialog" aria-modal="true" aria-label={preview.alt || imageLabel}
      onClick={() => { setPreview(undefined) }}>
      <button type="button" className={css.imagePreviewClose} aria-label={closeLabel}
        onClick={() => { setPreview(undefined) }}>×</button>
      <img src={preview.url} alt={preview.alt} onClick={event => { event.stopPropagation() }} />
    </div> : null}
  </>
}
