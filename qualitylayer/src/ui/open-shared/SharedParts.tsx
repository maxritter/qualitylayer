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
import { useArtifactTheme } from "../artifact/artifact-page-hooks.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { Frame } from "../reader/ArtifactFrame.tsx"
import { FullscreenDialog } from "../reader/VisualParts.tsx"
import { commentPlace, commentsWords, dayWords, holdsWords, kindWords } from "../share-words.ts"
import { Hint } from "../sidebar/Hint.tsx"
import { inAppTheme } from "./shared-look.ts"
import type { SharedReading } from "./use-reading.ts"
import "./open-shared.css"

const ICONS: Record<SharePreview["kind"], LucideIcon> = {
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

function CommentList({ comments }: { comments: readonly SharedComment[] }) {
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

/** The page itself, in the closed frame every artifact runs in. */
function PageLook({ preview }: { preview: SharePreview }) {
  const opener = useRef<HTMLButtonElement | null>(null)
  const [html, setHtml] = useState<string | null>(null)
  const [problem, setProblem] = useState(false)
  const [theme] = useArtifactTheme()
  const show = () => {
    setProblem(false)
    openSharedApi.page(preview.ticket).then(setHtml, () => setProblem(true))
  }
  const close = () => setHtml(null)
  return (
    <>
      <Button ref={opener} variant="ghost" size="sm" onClick={show}>
        <EyeIcon aria-hidden="true" />
        {problem ? "Try the page again" : "See the page"}
      </Button>
      <FullscreenDialog
        open={html !== null}
        title={preview.title}
        bar={<strong>{preview.title}</strong>}
        returnFocus={opener}
        onClose={close}
      >
        {html === null ? null : (
          <Frame html={inAppTheme(html, theme)} title={preview.title} fill onEscape={close} />
        )}
      </FullscreenDialog>
    </>
  )
}

/** What it is, before anything is written. */
export function SharedFacts({ preview, end }: { preview: SharePreview; end?: ReactNode }) {
  const { kind, title, round, sharedAt, contents, comments, omitted } = preview
  const Icon = ICONS[kind]
  const said = [
    kindWords(kind, round),
    holdsWords({ kind, contents }),
    ...(sharedAt === null ? [] : [`Shared ${dayWords(sharedAt)}`]),
  ]
  return (
    <section className="os-facts" aria-label="What was shared" data-testid="shared-facts">
      <div className="os-title">
        <Icon aria-hidden="true" />
        <b title={title}>{title}</b>
        {end}
      </div>
      <p className="os-line">{said.join(" · ")}</p>
      {omitted.length > 0 ? <p className="os-line">Left out: {omitted.join(", ")}</p> : null}
      <div className="os-more">
        <CommentList comments={comments} />
        <PageLook preview={preview} />
      </div>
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
