// Share: a page as a link anyone can open, or as a file on this computer. A page without a place of its
// own (a scheduled run's report, a stage's own words) leaves as a file only.

import { DownloadIcon, LinkIcon, LockOpenIcon, ShareIcon, XIcon } from "lucide-react"
import { type RefObject, useId, useImperativeHandle, useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { type SharePlace, shareApi, shareReason } from "../api-share.ts"
import { Segmented } from "../Segmented.tsx"
import { CommentsStay, PreviewFailed } from "./PreviewFailed.tsx"
import { CameWith, CommentsChoice } from "./ShareComments.tsx"
import { type ExportSource, ShareFile } from "./ShareFile.tsx"
import { Holds, NotIncluded, ShareLinkForm } from "./ShareLinkForm.tsx"
import { ShareLinkMade } from "./ShareLinkMade.tsx"
import { type CardLink, useShareLink } from "./use-share-link.ts"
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
  /** Opens the card from elsewhere, as what the bar says of the link does. */
  openRef?: RefObject<(() => void) | null>
}

const WAYS = [
  { id: "link", label: "Link", icon: <LinkIcon aria-hidden="true" /> },
  { id: "file", label: "File", icon: <DownloadIcon aria-hidden="true" /> },
] as const

function LinkSide({ shared, unit, held }: { shared: CardLink; unit: string; held: boolean }) {
  const { link, state } = shared
  const cameWith = <CameWith comments={state?.received?.comments ?? []} />
  if (link === null || state === null)
    return (
      <ShareLinkForm shared={shared} unit={unit} held={held}>
        {cameWith}
      </ShareLinkForm>
    )
  return (
    <ShareLinkMade link={link} state={state} shared={shared}>
      {cameWith}
    </ShareLinkMade>
  )
}

const NoPassword = () => (
  <p className="q-share-row">
    <LockOpenIcon aria-hidden="true" />
    <span>A file has no password</span>
  </p>
)

function FileSide({
  shared,
  props,
  open,
}: {
  shared: CardLink
  props: ShareCardProps
  open: boolean
}) {
  const { place, partial = false } = props
  const { choices, preview } = shared
  const whole =
    place === undefined || partial
      ? undefined
      : async (signal: AbortSignal, confirm?: string) => {
          shared.lookedAgain()
          const asked = { comments: choices.comments, ...shared.mark }
          return shareApi
            .file(place, { ...asked, ...(confirm ? { confirm } : {}) }, signal)
            .catch((cause: unknown) => {
              if (shareReason(cause) === "comments_changed") shared.lookAgain()
              throw cause
            })
        }
  return (
    <ShareFile
      source={props}
      open={open}
      {...(whole ? { whole } : {})}
      waits={!shared.ready}
      ask={shared.asks ? (backRef) => <PreviewFailed shared={shared} backRef={backRef} /> : null}
      goesAlong={
        <>
          {shared.ready || shared.asks ? null : <Holds state={null} />}
          <NotIncluded state={preview} />
          <CommentsChoice state={preview} choices={choices} changed={shared.changedComments} />
          <CommentsStay shared={shared} />
        </>
      }
      note={place === undefined ? undefined : <NoPassword />}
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
  useImperativeHandle(props.openRef, () => () => setOpen(true), [])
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
