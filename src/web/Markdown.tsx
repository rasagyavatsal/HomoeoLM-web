/** react-markdown + remark-gfm in its own chunk so the initial chat load stays fast. */

import { Suspense, lazy } from 'react'
import type { Options } from 'react-markdown'

const load = async () => {
  const [{ default: ReactMarkdown }, { default: remarkGfm }] = await Promise.all([
    import('react-markdown'),
    import('remark-gfm'),
  ])
  return {
    default: function GfmMarkdown(props: Options) {
      return <ReactMarkdown remarkPlugins={[remarkGfm, ...(props.remarkPlugins ?? [])]} {...props} />
    },
  }
}

const LazyMarkdown = lazy(load)

/** Preload the markdown renderer once a real conversation is opened or started. */
export function preloadMarkdown(): void {
  void load()
}

/** Markdown with GFM table support, shown as plain text until the renderer has loaded. */
export function Markdown(props: Options) {
  return (
    <Suspense fallback={<div className="whitespace-pre-wrap">{props.children}</div>}>
      <LazyMarkdown {...props} />
    </Suspense>
  )
}
