import { memo, useEffect, useState } from 'react'
import { CheckIcon, CopyIcon, FlagIcon, Share2Icon } from 'lucide-react'
import type { Components } from 'react-markdown'

import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { version } from '../../package.json'
import { Markdown } from './Markdown.tsx'

export const REPORT_EMAIL = 'vatsalrasagya1@gmail.com'
const MAX_MAILTO_CONTENT_CHARS = 1_500

// Defined once so streamed updates reuse component instances instead of remounting them.
const components: Components = {
  a({ href, children }) {
    if (!href) return <>{children}</>
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    )
  },
  img: () => null,
  table({ children }) {
    return (
      <div className="overflow-hidden rounded-[10px] border border-border bg-popover [overflow-wrap:normal]">
        <Table className="font-sans text-[0.8125rem] leading-[1.4]">{children}</Table>
      </div>
    )
  },
  thead({ children }) {
    return <TableHeader className="bg-moss-sunken">{children}</TableHeader>
  },
  tbody({ children }) {
    return <TableBody>{children}</TableBody>
  },
  tr({ children }) {
    return <TableRow className="border-border hover:bg-moss-hover/40">{children}</TableRow>
  },
  th({ children }) {
    return (
      <TableHead className="h-auto min-w-24 px-3 py-2 align-top font-semibold whitespace-normal text-foreground [overflow-wrap:normal]">
        {children}
      </TableHead>
    )
  },
  td({ children }) {
    return (
      <TableCell className="min-w-24 px-3 py-2 align-top whitespace-normal [overflow-wrap:normal]">
        {children}
      </TableCell>
    )
  },
}

interface AnswerProps {
  content: string
}

/** An answer's Markdown (including GFM tables); raw HTML is dropped by react-markdown. */
export const Answer = memo(function Answer({ content }: AnswerProps) {
  return (
    <div className="chat-prose">
      <Markdown components={components}>{content}</Markdown>
    </div>
  )
})

function reportHref(question: string, answer: string): string {
  const clip = (text: string) =>
    text.length > MAX_MAILTO_CONTENT_CHARS ? `${text.slice(0, MAX_MAILTO_CONTENT_CHARS).trimEnd()}…` : text
  const subject = 'Report: HomoeoLM answer'
  const body =
    'What is wrong with this answer?\n\n\n' +
    `---\nQuestion:\n${clip(question)}\n\nAnswer:\n${clip(answer)}\n\nWeb version ${version}`
  return `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}

interface AnswerActionsProps {
  question: string
  content: string
}

/** Copy, Share (when supported by the browser), and Report actions under a finished or stopped answer. */
export function AnswerActions({ question, content }: AnswerActionsProps) {
  const [copied, setCopied] = useState(false)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
    } catch {
      // Ignore clipboard permission denials.
    }
  }

  const share = async () => {
    try {
      await navigator.share({ title: 'HomoeoLM answer', text: content })
    } catch {
      // Dismissing the share sheet is not an error.
    }
  }

  const actionClass =
    'size-7 rounded-md text-moss-subtle hover:bg-moss-hover hover:text-foreground dark:hover:bg-moss-hover'

  return (
    <div className="inline-flex items-center gap-0.5" role="group" aria-label="Answer actions">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={actionClass}
            onClick={() => void copy()}
            aria-label={copied ? 'Copied' : 'Copy answer'}
          >
            {copied ? <CheckIcon className="size-4 text-primary" /> : <CopyIcon className="size-4" />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{copied ? 'Copied' : 'Copy answer'}</TooltipContent>
      </Tooltip>

      {canShare && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className={actionClass}
              onClick={() => void share()}
              aria-label="Share answer"
            >
              <Share2Icon className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Share answer</TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button asChild variant="ghost" size="icon-xs" className={actionClass}>
            <a href={reportHref(question, content)} aria-label="Report answer">
              <FlagIcon className="size-4" />
            </a>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Report answer</TooltipContent>
      </Tooltip>
    </div>
  )
}
