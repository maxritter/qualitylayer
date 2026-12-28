// The row above the list while links are selected: how many, one question, how far it is, and what
// became of them.

import {
  CircleCheckIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import type { SharedLink } from "../../../core/share/types.ts"
import { linksWords } from "../../share-words.ts"
import { type Deleted, type Deleting, selectableIds } from "./bulk.ts"
import { KEY_ROW, openSharing } from "./open.ts"
import type { Picking } from "./use-pick.ts"

function Bar({ lead, says, children }: { lead?: ReactNode; says: ReactNode; children: ReactNode }) {
  return (
    <fieldset className="sh-tools" data-testid="links-selection">
      <legend className="sr-only">Selected links</legend>
      {lead}
      <span className="sh-says" role="status">
        {says}
      </span>
      {children}
    </fieldset>
  )
}

/** A box that is on, off, or on for some of what it stands for. */
export function SomeBox({
  on,
  of,
  label,
  disabled = false,
  onChange,
}: {
  on: number
  of: number
  label?: string
  disabled?: boolean
  onChange: (on: boolean) => void
}) {
  const box = useRef<HTMLInputElement | null>(null)
  const some = on > 0 && on < of
  useEffect(() => {
    if (box.current) box.current.indeterminate = some
  }, [some])
  return (
    <input
      ref={box}
      type="checkbox"
      aria-label={label}
      checked={of > 0 && on === of}
      disabled={disabled || of === 0}
      onChange={() => onChange(on < of)}
    />
  )
}

type SelectionProps = {
  picking: Picking
  /** Every link the filter leaves. */
  shown: readonly SharedLink[]
  /** Those on the page of the list in sight. */
  onScreen: readonly SharedLink[]
  hasKey: boolean
}

/** Links on other pages of the list are never selected without a word. */
export function selectedWords(
  chosen: readonly SharedLink[],
  onScreen: readonly SharedLink[],
): string {
  const seen = new Set(onScreen.map(({ id }) => id))
  const away = chosen.filter(({ id }) => !seen.has(id)).length
  const more = away === 0 ? "" : `, ${away} of them on other pages`
  return `${chosen.length} selected${more}`
}

function Picked({ picking, shown, onScreen, hasKey }: SelectionProps) {
  const { chosen, ids, pick, close, ask } = picking
  const all = selectableIds(shown)
  const lead = (
    // biome-ignore lint/a11y/noLabelWithoutControl: the box is SomeBox's own input
    <label className="sh-all">
      <SomeBox
        on={all.filter((id) => ids.has(id)).length}
        of={all.length}
        onChange={(on) => pick(all, on)}
      />
      All {all.length}
    </label>
  )
  if (!hasKey)
    return (
      <Bar
        lead={lead}
        says={
          <>
            <KeyRoundIcon size={14} aria-hidden="true" />
            Deleting needs your ShipStatic key
          </>
        }
      >
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button variant="outline" onClick={() => openSharing(KEY_ROW)}>
          Add key
        </Button>
      </Bar>
    )
  return (
    <Bar lead={lead} says={selectedWords(chosen, onScreen)}>
      <Button variant="ghost" onClick={close}>
        Cancel
      </Button>
      <Button variant="destructive" disabled={chosen.length === 0} onClick={ask}>
        <Trash2Icon aria-hidden="true" />
        Delete {chosen.length === 0 ? "links" : linksWords(chosen.length)}
      </Button>
    </Bar>
  )
}

export function openWords(links: readonly SharedLink[]): string {
  const open = links.filter(({ locked }) => !locked).length
  if (open === 0) return links.length === 1 ? "It has a password." : "All have a password."
  if (open < links.length) return `${open} ${open === 1 ? "is" : "are"} open to anyone.`
  return open === 1 ? "It is open to anyone." : "All are open to anyone."
}

function Ask({ picking: { chosen, start, run } }: { picking: Picking }) {
  const keep = useRef<HTMLButtonElement | null>(null)
  useEffect(() => keep.current?.focus(), [])
  return (
    <Bar
      says={
        <>
          <b>Delete {linksWords(chosen.length)}?</b> {openWords(chosen)}{" "}
          {chosen.length === 1 ? "It stops" : "They stop"} working; downloaded copies stay.
        </>
      }
    >
      <Button ref={keep} variant="outline" onClick={start}>
        Keep
      </Button>
      <Button variant="destructive" onClick={() => void run()}>
        <Trash2Icon aria-hidden="true" />
        Delete {chosen.length}
      </Button>
    </Bar>
  )
}

function Running({ now: { done, of }, stop }: { now: Deleting; stop: () => void }) {
  return (
    <Bar
      lead={<LoaderCircleIcon size={15} className="animate-spin" aria-hidden="true" />}
      says={`Deleting ${done + 1} of ${of}`}
    >
      <progress className="sh-progress" max={of} value={done} aria-label="Links deleted" />
      <Button variant="outline" onClick={stop}>
        Stop
      </Button>
    </Bar>
  )
}

function goneWords({ gone, slow }: Deleted): string {
  if (slow.length === 0) return `${linksWords(gone.length)} deleted`
  const still = `${slow.length} may still open for a few minutes`
  return gone.length === 0 ? still : `${linksWords(gone.length)} deleted, ${still}`
}

/** What a run that ended early did: confirmed, under way and left are never added up. */
function partWords({ gone, slow, left }: Deleted): string {
  const done = gone.length > 0 || slow.length === 0 ? [`${gone.length} deleted`] : []
  const going = slow.length > 0 ? [`${slow.length} still being deleted`] : []
  return [...done, ...going, `${left.length} still ${left.length === 1 ? "works" : "work"}`].join(
    ", ",
  )
}

function Done({ said, picking: { run, close } }: { said: Deleted; picking: Picking }) {
  const { left, why, stopped } = said
  const last = useRef<HTMLButtonElement | null>(null)
  useEffect(() => last.current?.focus(), [])
  if (left.length === 0)
    return (
      <Bar
        lead={<CircleCheckIcon size={15} className="q-share-ok" aria-hidden="true" />}
        says={goneWords(said)}
      >
        <Button ref={last} variant="outline" onClick={close}>
          Done
        </Button>
      </Bar>
    )
  const one = left.length === 1
  return (
    <Bar
      lead={<TriangleAlertIcon size={15} className="sh-bad" aria-hidden="true" />}
      says={
        <>
          <b>{partWords(said)}.</b> {why ?? (stopped ? "You stopped it." : "")}
        </>
      }
    >
      <Button variant="ghost" onClick={close}>
        Leave {one ? "it" : "them"}
      </Button>
      <Button ref={last} variant="outline" onClick={() => void run()}>
        {why === null ? "Go on" : "Try again"}
      </Button>
    </Bar>
  )
}

export function LinkSelection(props: SelectionProps) {
  const { picking } = props
  const { phase } = picking
  if (phase.at === "ask") return <Ask picking={picking} />
  if (phase.at === "running") return <Running now={phase.now} stop={picking.stop} />
  if (phase.at === "done") return <Done said={phase.said} picking={picking} />
  return <Picked {...props} />
}
