// Share › Link once there is one: to copy, to open and to keep, and whether the page moved on since.

import {
  CheckIcon,
  CircleCheckIcon,
  ClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  HistoryIcon,
  ImportIcon,
  LinkIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button, ButtonLink } from "@/components/ui/button"
import { linkText } from "../../core/share/link.ts"
import type { ShareLink, ShareState } from "../../core/share/types.ts"
import { writeClipboardText } from "../clipboard.ts"
import { dayWords } from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"

const COPIED_MS = 1800

/** Copies, and says for a moment which of the texts it was. */
function useCopied() {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async (what: string, text: string) => {
    const done = await writeClipboardText(text)
    setFailed(!done)
    setCopied(done ? what : null)
  }
  return { copied, failed, copy }
}

type Copied = ReturnType<typeof useCopied>

function CopyIconButton({ what, text, clip }: { what: string; text: string; clip: Copied }) {
  const done = clip.copied === what
  return (
    <Hint label={done ? "Copied" : `Copy ${what}`}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy ${what}`}
        onClick={() => void clip.copy(what, text)}
      >
        {done ? (
          <CheckIcon className="q-share-ok" aria-hidden="true" />
        ) : (
          <CopyIcon aria-hidden="true" />
        )}
      </Button>
    </Hint>
  )
}

const plainAddress = (url: string) => url.replace(/^https:\/\//, "").replace(/\/$/, "")

function Addresses({ link, clip }: { link: ShareLink; clip: Copied }) {
  return (
    <>
      <div className="q-share-field">
        <span className="q-share-mono" title={link.url} data-testid="share-address">
          {plainAddress(link.url)}
        </span>
        <CopyIconButton what="address" text={link.url} clip={clip} />
        <Hint label="Open the page">
          <ButtonLink
            variant="ghost"
            size="icon-sm"
            aria-label="Open the page"
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLinkIcon aria-hidden="true" />
          </ButtonLink>
        </Hint>
      </div>
      {link.password === undefined ? null : (
        <div className="q-share-field">
          <span className="q-share-mono" title={link.password} data-testid="share-password">
            {link.password}
          </span>
          <CopyIconButton what="password" text={link.password} clip={clip} />
        </div>
      )}
    </>
  )
}

function LinkStatus({
  link,
  changed,
  onRenew,
}: {
  link: ShareLink
  changed: boolean
  onRenew: () => void
}) {
  const ready = link.password === undefined ? "Link ready" : "Link ready, with password"
  return (
    <div className="q-share-status">
      <p className="q-share-row" role="status" data-changed={changed || undefined}>
        {changed ? (
          <HistoryIcon aria-hidden="true" />
        ) : (
          <CircleCheckIcon className="q-share-ok" aria-hidden="true" />
        )}
        <span>{changed ? "This link shows an older version" : ready}</span>
      </p>
      {changed ? null : (
        <Button variant="ghost" size="sm" onClick={onRenew}>
          <LinkIcon aria-hidden="true" />
          New link
        </Button>
      )}
    </div>
  )
}

export function ShareLinkMade({
  link,
  state,
  onRenew,
  children,
}: {
  link: ShareLink
  state: ShareState
  onRenew: () => void
  /** What else there is to know before the link goes out. */
  children?: ReactNode
}) {
  const { changed } = state
  const clip = useCopied()
  const main = useRef<HTMLButtonElement | null>(null)
  // Before the card notices that Create link, which had the focus, is gone.
  useLayoutEffect(() => main.current?.focus(), [])
  const all = `${changed ? "old " : ""}link${link.password === undefined ? "" : " and password"}`
  const done = clip.copied === "all"
  return (
    <>
      <LinkStatus link={link} changed={changed} onRenew={onRenew} />
      <Addresses link={link} clip={clip} />
      {children}
      {changed ? (
        <Button ref={main} className="q-export-go" onClick={onRenew}>
          <LinkIcon aria-hidden="true" />
          New link
        </Button>
      ) : null}
      <Button
        ref={changed ? undefined : main}
        variant={changed ? "outline" : "default"}
        className="q-export-go"
        onClick={() => void clip.copy("all", linkText(link.url, link.password))}
      >
        {done ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        {done ? "Copied" : `Copy ${all}`}
      </Button>
      <span className="sr-only" role="status">
        {clip.copied === null ? "" : "Copied"}
      </span>
      {clip.failed ? (
        <p className="q-export-error" role="alert">
          This browser did not copy it. Select the text above and copy it.
        </p>
      ) : null}
      {state.note ? (
        <p className="q-export-warning" role="status">
          <TriangleAlertIcon aria-hidden="true" />
          <span>{state.note}</span>
        </p>
      ) : null}
      <div className="q-share-status">
        <p className="q-share-row">
          <ClockIcon aria-hidden="true" />
          <span>Ends {dayWords(link.ends)}</span>
        </p>
        {link.claim === undefined ? null : (
          <Hint label="Opens ShipStatic, where a free account keeps the page for good">
            <ButtonLink
              variant="outline"
              size="sm"
              href={link.claim}
              target="_blank"
              rel="noopener noreferrer"
            >
              Keep on ShipStatic
              <ExternalLinkIcon aria-hidden="true" />
            </ButtonLink>
          </Hint>
        )}
      </div>
      <p className="q-share-row">
        <ImportIcon aria-hidden="true" />
        <span>Opens in any browser or in QualityLayer</span>
      </p>
    </>
  )
}
