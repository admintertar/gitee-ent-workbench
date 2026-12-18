/** Markdown rendering and image preview for work-item descriptions. */
import { useEffect, useMemo, useState } from 'react'
import type { ComponentProps, CSSProperties } from 'react'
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

/** Only render HTTPS issue images, which are also the URLs accepted by the image preview. */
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

/** Remove inline image syntax from markdown while keeping the alt text readable. */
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

const MIN_PREVIEW_SCALE = 0.25
const MAX_PREVIEW_SCALE = 4
const PREVIEW_SCALE_STEP = 0.25

export function WorkItemDescription({
  value,
  imageLabel,
  descriptionLabel,
  emptyLabel,
  closeLabel,
  previousLabel,
  nextLabel,
  zoomOutLabel,
  zoomInLabel,
  rotateLabel,
  resetLabel,
}: {
  readonly value: string
  readonly imageLabel: string
  readonly descriptionLabel: string
  readonly emptyLabel: string
  readonly closeLabel: string
  readonly previousLabel: string
  readonly nextLabel: string
  readonly zoomOutLabel: string
  readonly zoomInLabel: string
  readonly rotateLabel: string
  readonly resetLabel: string
}) {
  const { text, images } = useMemo(() => extractImages(value), [value])
  const [previewIndex, setPreviewIndex] = useState<number>()
  const [scale, setScale] = useState(1)
  const [rotation, setRotation] = useState(0)
  const preview = previewIndex === undefined ? undefined : images[previewIndex]

  const openPreview = (index: number) => {
    setPreviewIndex(index)
    setScale(1)
    setRotation(0)
  }

  const closePreview = () => { setPreviewIndex(undefined) }

  const navigatePreview = (index: number) => {
    if (index < 0 || index >= images.length) return
    setPreviewIndex(index)
    setScale(1)
    setRotation(0)
  }

  const zoom = (change: number) => {
    setScale(current => Math.min(MAX_PREVIEW_SCALE, Math.max(MIN_PREVIEW_SCALE, current + change)))
  }

  useEffect(() => {
    if (previewIndex === undefined) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePreview()
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        navigatePreview(previewIndex - 1)
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        navigatePreview(previewIndex + 1)
      }
      if (event.key === '+' || event.key === '=') zoom(PREVIEW_SCALE_STEP)
      if (event.key === '-') zoom(-PREVIEW_SCALE_STEP)
      if (event.key.toLowerCase() === 'r') setRotation(current => (current + 90) % 360)
      if (event.key === '0') {
        setScale(1)
        setRotation(0)
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [images.length, previewIndex])

  return <>
    {images.length > 0 ? <section className={css.descriptionImages} aria-label={imageLabel}>
      <h3>{imageLabel}</h3>
      <div className={css.descriptionImageList}>
        {images.map((image, index) => <button key={image.url + '-' + index} type="button"
          className={css.descriptionImageButton} aria-label={image.alt || imageLabel}
          onClick={() => { openPreview(index) }}>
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
    {preview !== undefined && previewIndex !== undefined ? <div className={css.imagePreview} role="dialog" aria-modal="true" aria-label={preview.alt || imageLabel}
      onClick={closePreview}>
      <button type="button" className={css.imagePreviewClose} aria-label={closeLabel}
        onClick={closePreview}>×</button>
      <div className={css.imagePreviewViewport} onClick={event => { event.stopPropagation() }}>
        <img className={css.imagePreviewImage} src={preview.url} alt={preview.alt}
          style={{ '--image-preview-scale': scale, '--image-preview-rotation': rotation + 'deg' } as CSSProperties} />
      </div>
      <div className={css.imagePreviewToolbar} onClick={event => { event.stopPropagation() }}>
        <button type="button" title={previousLabel} aria-label={previousLabel} disabled={previewIndex === 0}
          onClick={() => { navigatePreview(previewIndex - 1) }}>‹</button>
        <button type="button" title={zoomOutLabel} aria-label={zoomOutLabel} disabled={scale <= MIN_PREVIEW_SCALE}
          onClick={() => { zoom(-PREVIEW_SCALE_STEP) }}>−</button>
        <output aria-label={imageLabel}>{previewIndex + 1} / {images.length}</output>
        <output>{Math.round(scale * 100)}%</output>
        <button type="button" title={zoomInLabel} aria-label={zoomInLabel} disabled={scale >= MAX_PREVIEW_SCALE}
          onClick={() => { zoom(PREVIEW_SCALE_STEP) }}>+</button>
        <button type="button" title={rotateLabel} aria-label={rotateLabel}
          onClick={() => { setRotation(current => (current + 90) % 360) }}>↻</button>
        <button type="button" title={resetLabel} aria-label={resetLabel} disabled={scale === 1 && rotation === 0}
          onClick={() => { setScale(1); setRotation(0) }}>1:1</button>
        <button type="button" title={nextLabel} aria-label={nextLabel} disabled={previewIndex === images.length - 1}
          onClick={() => { navigatePreview(previewIndex + 1) }}>›</button>
      </div>
    </div> : null}
  </>
}
