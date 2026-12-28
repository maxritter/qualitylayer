// What can be done to one link in its row: copy, open, and delete after one question.

import { ExternalLinkIcon, GlobeIcon, KeyRoundIcon, LockIcon, Trash2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button, ButtonLink } from "@/components/ui/button"
import type { SharedLink } from "../../../core/share/types.ts"
import { shareLinksApi } from "../../api-share.ts"
import { CopyIconButton, useCopied } from "../../export/copy-button.tsx"
import { endsWords, shareProblem } from "../../share-words.ts"
import { Hint } from "../../sidebar/Hint.tsx"
import { selectableIds } from "./bulk.ts"
import type { Picking } from "./use-pick.ts"

export const BARE = "Made without a key, so it can’t be deleted. It ends by itself"
/** How long a deleted link says so before its row goes. */
const GONE_MS = 2400

export type Doing = { at: "still" | "ask" | "deleting" | "deleted" } | { at: "failed"; why: string }

export type RowContext = {
  hasKey: boolean
  /** Links are being selected: a box before each row in place of its buttons. */
  picking: Picking | null
  changed: ReadonlySet<string>
  /** Every link, also what the filter leaves out: deleting asks about all of a page. */
  live: readonly SharedLink[]
  onGone: (id: string) => void
  /** ShipStatic took the deletion and the address still opens. */
  onSlow: (id: string) => void
}

/** Deleting a link in its own row, alone or with the other links of its page. */
export function useDelete(
  { id }: SharedLink,
  { onGone, onSlow }: Pick<RowContext, "onGone" | "onSlow">,
) {
  const [doing, setDoing] = useState<Doing>({ at: "still" })
  /** Takes the deleted link off the list: after its row said so, or when the row goes before that. */
  const leave = useRef<(() => void) | null>(null)
  const inSight = useRef(true)
  useEffect(() => {
    inSight.current = true
    return () => {
      inSight.current = false
      leave.current?.()
    }
  }, [])
  const one = async (each: string) => {
    const { gone } = await shareLinksApi.remove(each)
    if (!gone) onSlow(each)
    else if (each !== id) onGone(each)
    return gone
  }
  /** This one goes last, so its row is there to say how it went. */
  const remove = async (others: readonly string[] = []) => {
    setDoing({ at: "deleting" })
    try {
      for (const other of others) await one(other)
      if (!(await one(id))) return setDoing({ at: "still" })
      if (!inSight.current) return onGone(id)
      setDoing({ at: "deleted" })
      const timer = setTimeout(() => leave.current?.(), GONE_MS)
      leave.current = () => {
        leave.current = null
        clearTimeout(timer)
        onGone(id)
      }
    } catch (cause) {
      const why = shareProblem(cause, "ShipStatic took too long, so the link may still work.")
      setDoing({ at: "failed", why })
    }
  }
  return {
    doing,
    remove,
    ask: () => setDoing({ at: "ask" }),
    keep: () => setDoing({ at: "still" }),
  }
}

type Deleter = ReturnType<typeof useDelete>

function Ends({ link }: { link: SharedLink }) {
  const Lock = link.locked ? LockIcon : GlobeIcon
  const says = link.locked ? "With password" : "Open to anyone with the link"
  return (
    <span className="sh-ends">
      <Hint label={says}>
        <span className="sh-lock">
          <Lock size={13} role="img" aria-label={says} />
        </span>
      </Hint>
      {endsWords(link.ends)}
    </span>
  )
}

function whyNot({ deletable }: SharedLink, hasKey: boolean): string | null {
  if (!deletable) return BARE
  return hasKey ? null : "Add your ShipStatic key to delete it"
}

function Buttons({
  link,
  hasKey,
  onAsk,
}: {
  link: SharedLink
  hasKey: boolean
  onAsk: () => void
}) {
  const clip = useCopied()
  const blocked = whyNot(link, hasKey)
  return (
    <span className="sh-acts">
      <Ends link={link} />
      <span className="sh-icons">
        <CopyIconButton
          what="link"
          text={() => link.url}
          clip={clip}
          onFailed={() => toast.error("The link was not copied. Try again.")}
        />
        {link.passwordKnown ? (
          <CopyIconButton
            what="password"
            icon={KeyRoundIcon}
            text={() => shareLinksApi.password(link.id)}
            clip={clip}
            onFailed={() => toast.error("The password was not copied. Try again.")}
          />
        ) : (
          // Its place stays, so the buttons of all rows stand under each other.
          <span className="sh-gap" />
        )}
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
        <Hint label={blocked ?? "Delete link"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={blocked === null ? "Delete link" : `Delete link. ${blocked}`}
            aria-disabled={blocked !== null}
            onClick={() => (blocked === null ? onAsk() : undefined)}
          >
            <Trash2Icon aria-hidden="true" />
          </Button>
        </Hint>
      </span>
    </span>
  )
}

function Question({
  busy,
  others,
  remove,
  keep,
}: Pick<Deleter, "remove" | "keep"> & {
  busy: boolean
  /** The page's other links, when this is its newest. */
  others: readonly string[]
}) {
  const first = useRef<HTMLButtonElement | null>(null)
  useEffect(() => first.current?.focus(), [])
  const several = others.length > 0
  return (
    <span className="sh-acts">
      <Button ref={first} variant="outline" size="sm" disabled={busy} onClick={keep}>
        Keep it
      </Button>
      <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove()}>
        <Trash2Icon aria-hidden="true" />
        {several ? "Only the newest" : "Delete link"}
      </Button>
      {several ? (
        <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove(others)}>
          All {others.length + 1} links
        </Button>
      ) : null}
    </span>
  )
}

/** The other links that go with the newest of a page; none for an earlier one. */
export function othersOf(link: SharedLink, live: readonly SharedLink[]): string[] {
  const same = live.filter(({ page }) => page === link.page)
  if (same.some(({ at }) => at > link.at)) return []
  return selectableIds(same.filter(({ id }) => id !== link.id))
}

export function LinkControl({
  link,
  deleter,
  hasKey,
  picking,
  live,
}: Pick<RowContext, "hasKey" | "picking" | "live"> & { link: SharedLink; deleter: Deleter }) {
  const { doing, ask } = deleter
  if (picking !== null) return <Ends link={link} />
  if (doing.at === "deleted" || link.deleting) return null
  if (doing.at === "ask" || doing.at === "deleting")
    return <Question {...deleter} busy={doing.at === "deleting"} others={othersOf(link, live)} />
  return <Buttons link={link} hasKey={hasKey} onAsk={ask} />
}
