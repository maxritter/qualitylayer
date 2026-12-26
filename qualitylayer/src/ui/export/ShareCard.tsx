// Share: a page as a link anyone can open, or as a file on this computer. A page without a place of its
// own (a scheduled run's report, a stage's own words) leaves as a file only.

import { DownloadIcon, LinkIcon, MessagesSquareIcon, ShareIcon, XIcon } from "lucide-react"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { SharedComment } from "../../core/share/types.ts"
import { type SharePlace, shareApi } from "../api-share.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { Segmented } from "../Segmented.tsx"
import { commentPlace } from "../share-words.ts"
import { type ExportSource, ShareFile } from "./ShareFile.tsx"
import { CommentsChoice, ShareLinkForm } from "./ShareLinkForm.tsx"
import { ShareLinkMade } from "./ShareLinkMade.tsx"
import { type SharedLink, useShareLink } from "./use-share-link.ts"
import "./export.css"
import "./share.css"

export { downloadExport } from "./download-export.ts"
export type { ExportScope, ExportWriter } from "./ShareFile.tsx"

export type ShareCardProps = ExportSource & {
  /** The page as the server knows it; without one there is no link and the file cannot be opened again. */
  place?: SharePlace
  /** A part of the page is on the screen (a section, a state, a variation): its file shows that part. */
  partial?: boolean
  /** The person still reads the version before: its file is that one, a link takes the newer. */
  held?: boolean
  disabled?: boolean
}

const WAYS = [
  { id: "link", label: "Link", icon: <LinkIcon aria-hidden="true" /> },
  { id: "file", label: "File", icon: <DownloadIcon aria-hidden="true" /> },
] as const

/** The page is somebody else's: the open comments that came with it stay here. */
function CameWith({ comments }: { comments: readonly SharedComment[] }) {
  if (comments.length === 0) return null
  return (
    <Disclosure
      className="q-share-came"
      head={
        <>
          <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
          {comments.length} received {comments.length === 1 ? "comment" : "comments"} · not included
        </>
      }
    >
      <ul>
        {comments.map((comment, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is read once and never reordered
          <li key={at}>
            {commentPlace(comment) ? <b>{commentPlace(comment)}</b> : null}
            {comment.remark}
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}

function LinkSide({ shared, unit, held }: { shared: SharedLink; unit: string; held: boolean }) {
  const { link, state } = shared
  const cameWith = <CameWith comments={state?.received?.comments ?? []} />
  if (link === null || state === null)
    return (
      <ShareLinkForm shared={shared} unit={unit} held={held}>
        {cameWith}
      </ShareLinkForm>
    )
  return (
    <ShareLinkMade link={link} state={state} onRenew={shared.renew}>
      {cameWith}
    </ShareLinkMade>
  )
}

function FileSide({
  shared,
  props,
  open,
}: {
  shared: SharedLink
  props: ShareCardProps
  open: boolean
}) {
  const { place, partial = false } = props
  const { choices, state } = shared
  const whole =
    place === undefined || partial
      ? undefined
      : (signal: AbortSignal) => shareApi.file(place, choices.comments, signal)
  return (
    <ShareFile
      source={props}
      open={open}
      {...(whole ? { whole } : {})}
      comments={<CommentsChoice count={state?.contents.comments ?? 0} choices={choices} />}
    />
  )
}

function triggerTitle(linkable: boolean, writable: boolean): string {
  if (linkable) return "Share: a link anyone can open, or a file"
  return writable ? "Save as a file" : "Share is available in the App"
}

export function ShareCard(props: ShareCardProps) {
  const { title, place, unit = "page", held = false, disabled = false, write } = props
  const id = useId()
  const [open, setOpen] = useState(false)
  const [way, setWay] = useState<"link" | "file">("link")
  const shared = useShareLink(place, open)
  const linkable = place !== undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || (!linkable && !write)}
            title={triggerTitle(linkable, write !== undefined)}
            aria-label="Share"
            data-testid="share-trigger"
          />
        }
      >
        <ShareIcon aria-hidden="true" />
        <span className="q-export-word">Share</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={8}
        className="q-export q-share"
        aria-labelledby={`${id}-title`}
        data-testid="share-card"
      >
        <div className="q-export-head">
          <b id={`${id}-title`}>Share</b>
          <span title={title}>{title}</span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close share"
            onClick={() => setOpen(false)}
          >
            <XIcon aria-hidden="true" />
          </Button>
        </div>
        {linkable ? (
          <Segmented
            size="md"
            label="Share as"
            value={way}
            options={[...WAYS]}
            onChange={(next) => setWay(next)}
          />
        ) : null}
        {linkable && way === "link" ? (
          <LinkSide shared={shared} unit={unit} held={held} />
        ) : (
          <FileSide shared={shared} props={props} open={open} />
        )}
      </PopoverContent>
    </Popover>
  )
}
