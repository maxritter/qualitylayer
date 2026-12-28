// When a link ends, and what the person can do about it: delete it with their key, or keep it with a
// ShipStatic account.

import { ClockIcon, ExternalLinkIcon, KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { Button, ButtonLink } from "@/components/ui/button"
import { linkId } from "../../core/share/link.ts"
import type { SharedLink, ShareLink, ShareState } from "../../core/share/types.ts"
import { shareLinksApi } from "../api-share.ts"
import { selectableIds } from "../settings/sharing/bulk.ts"
import { KEY_ROW, openSharing } from "../settings/sharing/open.ts"
import { DELETE_ASKS, endsWords } from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import type { CardLink } from "./use-share-link.ts"

/** The earlier links of this page that can be deleted with it, once they were looked up. */
type Earlier = { status: "looking" | "failed" | "known"; ids: readonly string[] }
const NO_EARLIER: Earlier = { status: "known", ids: [] }
const LOOKING: Earlier = { status: "looking", ids: [] }
const FAILED: Earlier = { status: "failed", ids: [] }

function earlierIn(links: readonly SharedLink[], own: string): Earlier {
  const page = links.find(({ id }) => id === own)?.page
  if (page === undefined) return FAILED
  const others = links.filter((each) => each.page === page && each.id !== own)
  return { status: "known", ids: selectableIds(others) }
}

/** `asked` while the question is open; `none`: the last look at the page found no earlier link. */
function useEarlier(own: string, { asked, none }: { asked: boolean; none: boolean }): Earlier {
  const [found, setFound] = useState<Earlier>(LOOKING)
  const looks = asked && !none
  useEffect(() => {
    if (!looks) return
    let live = true
    shareLinksApi.all().then(
      ({ links }) => live && setFound(earlierIn(links, own)),
      () => live && setFound(FAILED),
    )
    return () => {
      live = false
      // The next question looks anew.
      setFound(LOOKING)
    }
  }, [own, looks])
  return none ? NO_EARLIER : found
}

const askWords = (own: string, { status }: Earlier): string => {
  if (status === "looking") return "Looking for earlier links…"
  return status === "failed"
    ? `The earlier links could not be read. This deletes only ${own}.shipstatic.com.`
    : DELETE_ASKS
}
const oneWords = ({ status, ids }: Earlier): string => {
  if (status === "failed") return "Delete only this link"
  return ids.length > 0 ? "Only the newest" : "Delete link"
}

/** One question where the button was; the focus stands on keeping the link. */
function Ask({
  own,
  busy,
  earlier,
  onKeep,
  onDelete,
}: {
  own: string
  busy: boolean
  earlier: Earlier
  onKeep: () => void
  onDelete: (earlier: readonly string[]) => void
}) {
  const keep = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => keep.current?.focus(), [])
  // Not disabled: the focus stays in the card while it is deleted.
  const unlessBusy = (act: () => void) => () => {
    if (busy) return
    act()
  }
  // The form that follows stands elsewhere in the card: until then the card itself has the focus.
  const remove = (others: readonly string[]) =>
    unlessBusy(() => {
      if (waits) return
      keep.current?.closest<HTMLElement>("[data-testid=share-card]")?.focus()
      onDelete(others)
    })
  const { ids } = earlier
  // What a button deletes is said before it can be pressed.
  const waits = busy || earlier.status === "looking"
  return (
    <fieldset className="q-share-ask" data-testid="share-delete">
      <legend className="sr-only">Delete this link</legend>
      <p className="q-share-row" role="status">
        <Trash2Icon aria-hidden="true" />
        <span>{busy ? "Deleting…" : askWords(own, earlier)}</span>
      </p>
      <div className="q-share-actions">
        <Button ref={keep} variant="outline" aria-disabled={busy} onClick={unlessBusy(onKeep)}>
          Keep it
        </Button>
        <Button
          variant="destructive"
          className="q-export-go"
          aria-disabled={waits}
          aria-busy={busy}
          onClick={remove([])}
        >
          <Trash2Icon aria-hidden="true" />
          {oneWords(earlier)}
        </Button>
        {ids.length > 0 ? (
          <Button variant="destructive" aria-disabled={busy} onClick={remove(ids)}>
            All {ids.length + 1} links
          </Button>
        ) : null}
      </div>
    </fieldset>
  )
}

const ToKey = ({ children }: { children: string }) => (
  <button type="button" className="q-link" onClick={() => openSharing(KEY_ROW)}>
    {children}
  </button>
)

function Problem({ shared: { problem, reason } }: { shared: CardLink }) {
  if (problem === null) return null
  return (
    <p className="q-export-error" role="alert">
      {problem} {reason === "key" ? <ToKey>Check the key</ToKey> : null}
    </p>
  )
}

/** Why there is nothing to delete here, or what it needs. */
function NeedsKey({ link, hasKey }: { link: ShareLink; hasKey: boolean }) {
  if (link.deletable && hasKey) return null
  return (
    <p className="q-share-row">
      <KeyRoundIcon aria-hidden="true" />
      {link.deletable ? (
        <span>
          To delete it, <ToKey>add your ShipStatic key</ToKey>
        </span>
      ) : (
        <span>
          It can’t be deleted sooner.{" "}
          {hasKey ? null : (
            <>
              <ToKey>Add a key</ToKey> for the next one
            </>
          )}
        </span>
      )}
    </p>
  )
}

function Keep({ claim }: { claim: string }) {
  return (
    <Hint label="Opens ShipStatic, where a free account keeps the page for good">
      <ButtonLink
        variant="outline"
        size="sm"
        href={claim}
        target="_blank"
        rel="noopener noreferrer"
      >
        Keep on ShipStatic
        <ExternalLinkIcon aria-hidden="true" />
      </ButtonLink>
    </Hint>
  )
}

export function LinkEnds({
  link,
  state: { key: hasKey, earlier: count },
  shared,
}: {
  link: ShareLink
  state: ShareState
  shared: CardLink
}) {
  const [asking, setAsking] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const wasAsking = useRef(false)
  const busy = shared.doing === "deleting"
  const open = asking || busy
  const own = linkId(link.url)
  const earlier = useEarlier(own, { asked: asking, none: shared.seen && count === 0 })
  // The question and its button take each other's place, and the focus goes along before the card
  // notices that what had it is gone.
  useLayoutEffect(() => {
    if (wasAsking.current && !open) opener.current?.focus()
    wasAsking.current = open
  }, [open])
  if (open)
    return (
      <Ask
        own={own}
        busy={busy}
        earlier={earlier}
        onKeep={() => setAsking(false)}
        onDelete={(others) => void shared.remove(others).finally(() => setAsking(false))}
      />
    )
  return (
    <>
      <Problem shared={shared} />
      <div className="q-share-status">
        <p className="q-share-row">
          <ClockIcon aria-hidden="true" />
          <span>{endsWords(link.ends)}</span>
        </p>
        {link.deletable && hasKey ? (
          <Button
            ref={opener}
            variant="outline"
            size="sm"
            onClick={() => {
              shared.hush()
              setAsking(true)
            }}
          >
            <Trash2Icon aria-hidden="true" />
            Delete link
          </Button>
        ) : null}
        {link.claim === undefined ? null : <Keep claim={link.claim} />}
      </div>
      <NeedsKey link={link} hasKey={hasKey} />
    </>
  )
}
