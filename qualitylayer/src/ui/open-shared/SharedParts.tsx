// What somebody shared, as Open shared and New task show it: the password it asks for, why it did not
// open, and what it is.

import {
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  LoaderCircleIcon,
  LockIcon,
  LockOpenIcon,
  type LucideIcon,
  MessagesSquareIcon,
  NetworkIcon,
  RotateCwIcon,
  ScanEyeIcon,
  ShapesIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { SharedComment, SharePreview } from "../../core/share/types.ts"
import { openSharedApi } from "../api-share.ts"
import { Disclosure } from "../kit/Fold.tsx"
import {
  commentPlace,
  commentsWords,
  dayWords,
  holdsWords,
  kindWords,
  omittedWords,
} from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { SharedPicture, usePageLook, WholePage } from "./SharedPicture.tsx"
import type { SharedReading } from "./use-reading.ts"
import "./open-shared.css"

export const KIND_ICONS: Record<SharePreview["kind"], LucideIcon> = {
  plan: NetworkIcon,
  verify: ShieldCheckIcon,
  review: ScanEyeIcon,
  stage: FileTextIcon,
  artifact: ShapesIcon,
  page: FileTextIcon,
}

function PasswordAsked({
  wrong,
  given,
  onUnlock,
}: {
  wrong: boolean
  given: string
  onUnlock: (password: string) => void
}) {
  const field = useRef<HTMLInputElement | null>(null)
  const [password, setPassword] = useState(given)
  const [shown, setShown] = useState(false)
  useEffect(() => field.current?.select(), [])
  const unlock = () => {
    if (password.trim() !== "") onUnlock(password.trim())
  }
  return (
    <>
      <div className="os-field" data-testid="shared-password">
        <LockIcon aria-hidden="true" />
        <input
          ref={field}
          type={shown ? "text" : "password"}
          className="os-mono"
          aria-label="Password"
          aria-invalid={wrong}
          placeholder="Password"
          value={password}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setPassword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return
            event.preventDefault()
            unlock()
          }}
        />
        <Hint label={shown ? "Hide password" : "Show password"}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Show password"
            aria-pressed={shown}
            onClick={() => setShown((was) => !was)}
          >
            {shown ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
          </Button>
        </Hint>
        <Button variant="outline" size="sm" disabled={password.trim() === ""} onClick={unlock}>
          <LockOpenIcon aria-hidden="true" />
          Unlock
        </Button>
      </div>
      <p className={wrong ? "os-problem" : "os-hint"} role={wrong ? "alert" : "status"}>
        {wrong
          ? "That is not the password. Check it and try again."
          : "This page asks for its password."}
      </p>
    </>
  )
}

export function CommentList({ comments }: { comments: readonly SharedComment[] }) {
  if (comments.length === 0) return null
  return (
    <Disclosure
      className="os-comments"
      head={
        <>
          <MessagesSquareIcon className="size-3.5" aria-hidden="true" />
          {commentsWords(comments.length)}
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

const designName = (file: string) => file.replace(/\.html$/, "")

/** Which designs come along with a plan that has several. */
function DesignList({ designs }: { designs: readonly string[] }) {
  if (designs.length < 2) return null
  return (
    <Disclosure
      className="os-comments os-designs"
      head={
        <>
          <ShapesIcon className="size-3.5" aria-hidden="true" />
          All {designs.length} designs come along
        </>
      }
    >
      <ul>
        {designs.map((file) => (
          <li key={file}>{designName(file)}</li>
        ))}
      </ul>
    </Disclosure>
  )
}

function saidOf({ kind, design, round, sharedAt, contents, omitted }: SharePreview) {
  return {
    said: [
      kindWords(kind, round, design),
      holdsWords({ kind, contents }),
      ...(sharedAt === null ? [] : [`Shared ${dayWords(sharedAt)}`]),
    ],
    left: omittedWords(omitted),
  }
}

/**
 * What it is, before anything is written. `picture`: where the person decides about it; once they have,
 * its name is enough. `file`: the page a task takes along.
 */
export function SharedFacts({
  preview,
  end,
  picture = false,
  file,
}: {
  preview: SharePreview
  end?: ReactNode
  picture?: boolean
  file?: File
}) {
  const { kind, title, contents, comments } = preview
  // The App keeps what it read for a quarter of an hour; after that the page a task takes along shows it.
  const look = usePageLook(
    () =>
      openSharedApi
        .page(preview.ticket)
        .catch((cause: unknown) => (file ? file.text() : Promise.reject(cause))),
    picture,
  )
  const [open, setOpen] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const Icon = KIND_ICONS[kind]
  const { said, left } = saidOf(preview)
  const show = () => {
    setOpen(true)
    if (look.html === null) look.read()
  }
  return (
    <section className="os-facts" aria-label="What was shared" data-testid="shared-facts">
      {picture ? <SharedPicture html={look.html} title={title} onOpen={show} /> : null}
      <div className="os-said">
        <div className="os-title">
          <Icon aria-hidden="true" />
          <b title={title}>{title}</b>
          {end}
        </div>
        {(picture ? said : [said.join(" · ")]).map((line) => (
          <p key={line} className="os-line">
            {line}
          </p>
        ))}
        {left === null ? null : (
          <p className="os-line" title={preview.omitted.join("\n")}>
            {left}
          </p>
        )}
        <div className="os-more">
          <CommentList comments={comments} />
          <Button ref={opener} variant="ghost" size="sm" onClick={show}>
            <EyeIcon aria-hidden="true" />
            {look.failed ? "Try the page again" : "See the page"}
          </Button>
        </div>
        <DesignList designs={contents.designs} />
      </div>
      <WholePage
        html={look.html}
        title={title}
        open={open}
        opener={opener}
        onClose={() => setOpen(false)}
      />
    </section>
  )
}

/** Everything a reading can be but read. */
export function ReadingState({ shared }: { shared: SharedReading }) {
  const { reading, source, read } = shared
  if (reading.at === "reading")
    return (
      <p className="os-hint" role="status" data-testid="shared-reading">
        <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
        Reading the page…
      </p>
    )
  if (reading.at === "locked" && source !== null && "link" in source)
    return (
      <PasswordAsked
        key={source.link}
        wrong={reading.wrong}
        given={source.password ?? ""}
        onUnlock={(password) => void read({ link: source.link, password })}
      />
    )
  if (reading.at !== "failed") return null
  return (
    <div className="os-failed" role="alert" data-testid="shared-problem">
      <TriangleAlertIcon aria-hidden="true" />
      <span>{reading.message}</span>
      {reading.again && source !== null ? (
        <Button variant="outline" size="sm" onClick={() => void read(source)}>
          <RotateCwIcon aria-hidden="true" />
          Try again
        </Button>
      ) : null}
    </div>
  )
}
