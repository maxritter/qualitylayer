// Share › Link once there is one: to copy, to open, to delete or keep, and whether the page moved on
// since.

import {
  CheckIcon,
  CircleCheckIcon,
  ClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  HistoryIcon,
  ImportIcon,
  LinkIcon,
  type LucideIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef } from "react"
import { Button, ButtonLink } from "@/components/ui/button"
import { linkText } from "../../core/share/link.ts"
import type { ShareLink, ShareState } from "../../core/share/types.ts"
import { openSharing } from "../settings/sharing/open.ts"
import { plainAddress } from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { type Copied, CopyIconButton, useCopied } from "./copy-button.tsx"
import { LinkEnds } from "./ShareLinkEnds.tsx"
import { Going } from "./ShareLinkForm.tsx"
import type { CardLink } from "./use-share-link.ts"

function Addresses({ link, clip }: { link: ShareLink; clip: Copied }) {
  return (
    <>
      <div className="q-share-field">
        <span className="q-share-mono" title={link.url} data-testid="share-address">
          {plainAddress(link.url)}
        </span>
        <CopyIconButton what="address" text={() => link.url} clip={clip} />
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
          <CopyIconButton what="password" text={() => link.password ?? ""} clip={clip} />
        </div>
      )}
    </>
  )
}

type Verdict = "ready" | "changed" | "checking" | "unchecked"

/** What the last look at the page says of its link; an earlier look says nothing of now. */
function verdictOf({ seen, unread }: CardLink, changed: boolean): Verdict {
  if (unread !== null) return "unchecked"
  if (!seen) return "checking"
  return changed ? "changed" : "ready"
}

const VERDICTS: Record<Verdict, { Icon: LucideIcon; words: string }> = {
  ready: { Icon: CircleCheckIcon, words: "Link ready" },
  changed: { Icon: HistoryIcon, words: "This link shows an older version" },
  checking: { Icon: ClockIcon, words: "Checking whether the page changed…" },
  unchecked: { Icon: TriangleAlertIcon, words: "Could not check whether the page changed" },
}

function LinkStatus({
  verdict,
  locked,
  busy,
  onRenew,
  onAgain,
}: {
  verdict: Verdict
  locked: boolean
  busy: boolean
  onRenew: () => void
  onAgain: () => void
}) {
  const { Icon, words } = VERDICTS[verdict]
  const ready = verdict === "ready"
  const warns = verdict === "changed" || verdict === "unchecked"
  return (
    <div className="q-share-status">
      <p className="q-share-row" role="status" data-changed={warns || undefined}>
        <Icon className={ready ? "q-share-ok" : undefined} aria-hidden="true" />
        <span>{ready && locked ? `${words}, with password` : words}</span>
      </p>
      {verdict === "unchecked" ? (
        <Button variant="ghost" size="sm" onClick={onAgain}>
          <RefreshCwIcon aria-hidden="true" />
          Try again
        </Button>
      ) : null}
      {ready ? (
        <Button variant="ghost" size="sm" disabled={busy} onClick={onRenew}>
          <LinkIcon aria-hidden="true" />
          New link
        </Button>
      ) : null}
    </div>
  )
}

/** How it opens, or that an earlier one still does, and the way to every link. */
function Others({ earlier }: { earlier: number }) {
  return (
    <div className="q-share-status">
      <p className="q-share-row">
        {earlier > 0 ? <HistoryIcon aria-hidden="true" /> : <ImportIcon aria-hidden="true" />}
        <span>
          {earlier > 0
            ? `${earlier} earlier ${earlier === 1 ? "link still works" : "links still work"}`
            : "Opens in a browser or QualityLayer"}
        </span>
      </p>
      <Button variant="ghost" size="sm" onClick={() => openSharing()}>
        All links
      </Button>
    </div>
  )
}

export function ShareLinkMade({
  link,
  state,
  shared,
  children,
}: {
  link: ShareLink
  state: ShareState
  shared: CardLink
  /** What else there is to know before the link goes out. */
  children?: ReactNode
}) {
  const verdict = verdictOf(shared, state.changed)
  const changed = verdict === "changed"
  const { renew } = shared
  const busy = shared.doing === "deleting"
  const clip = useCopied()
  const main = useRef<HTMLButtonElement | null>(null)
  // Before the card notices that Create link, which had the focus, is gone.
  useLayoutEffect(() => main.current?.focus(), [])
  const all = `${changed ? "old " : ""}link${link.password === undefined ? "" : " and password"}`
  const done = clip.copied === "all"
  return (
    <>
      <LinkStatus
        verdict={verdict}
        locked={link.password !== undefined}
        busy={busy}
        onRenew={renew}
        onAgain={() => {
          // The button goes while the page is read; the focus stays in the card.
          main.current?.focus()
          shared.readAgain()
        }}
      />
      <Addresses link={link} clip={clip} />
      {children}
      {changed ? (
        <Button ref={main} className="q-export-go" disabled={busy} onClick={renew}>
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
      <Going ids={shared.going} />
      <LinkEnds link={link} state={state} shared={shared} />
      <Others earlier={state.earlier} />
    </>
  )
}
