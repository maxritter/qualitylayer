// What a pull request review hands over: the summary, then each drafted comment on the lines it
// stands on, ready to copy. Nothing is posted for the person, so the page says where each one goes.

import { CopyIcon, ExternalLinkIcon, FileCodeIcon, MessageSquareTextIcon } from "lucide-react"
import type { ReactNode } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import type { Api, TaskDetail } from "../../api.ts"
import { writeClipboardText } from "../../clipboard.ts"
import { plural } from "../../factory/factory-helpers.ts"
import { useQuery } from "../../hooks-query.ts"
import { MarkdownPreview } from "../../shell/MarkdownPreview.tsx"
import { changedFilesUrl, type Draft, type DraftPlace, placeWords } from "./review-drafts.ts"

async function copy(text: string, done: string) {
  if (await writeClipboardText(text).catch(() => false)) toast.success(done)
  else toast.error("Your browser did not allow copying. Select the text instead.")
}

/** The reviewed lines with the comment's own marked; nothing when they cannot be read. */
function PlaceLines({ task, place, api }: { task: TaskDetail; place: DraftPlace; api?: Api }) {
  const read = api?.reviewedCode
  const code = useQuery(
    () => (read ? read(task.id, place).catch(() => null) : Promise.resolve(null)),
    [read, task.id, place.file, place.line, place.end],
  ).data
  if (!code) return null
  return (
    <pre className="fs-draft-code" data-testid="review-draft-code">
      {code.lines.map((text, index) => {
        const n = code.start + index
        return (
          <span key={n} data-at={(n >= place.line && n <= place.end) || undefined}>
            <i>{n}</i>
            <code>{text || " "}</code>
          </span>
        )
      })}
    </pre>
  )
}

function DraftCard({
  draft,
  head,
  children,
}: {
  draft: Draft
  head: ReactNode
  children?: ReactNode
}) {
  return (
    <li className="fs-draft" data-testid="review-draft">
      <div className="fs-draft-head">
        {head}
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => void copy(draft.body, "Comment copied")}
        >
          <CopyIcon size={13} aria-hidden="true" />
          Copy
        </Button>
      </div>
      {children}
      <div className="fs-draft-body">
        <MarkdownPreview text={draft.body} />
      </div>
    </li>
  )
}

export function ReviewDrafts({
  task,
  drafts,
  api,
}: {
  task: TaskDetail
  drafts: readonly Draft[]
  api?: Api
}) {
  const url = changedFilesUrl(task.ticket?.url) ?? changedFilesUrl(task.request)
  const comments = drafts.filter((draft) => draft.place !== null)
  // The summary first: it says what the review found before any single line does.
  const others = drafts.filter((draft) => draft.place === null)
  return (
    <>
      <div className="fs-draft-use">
        <p className="fs-quiet">
          Nothing is posted for you. Copy a comment and paste it on its line in the pull request.
        </p>
        {url ? (
          <a className="q-btn sm" href={url} target="_blank" rel="noreferrer">
            <ExternalLinkIcon size={14} aria-hidden="true" />
            Open pull request
          </a>
        ) : null}
      </div>
      {others.length > 0 ? (
        <ul className="fs-drafts">
          {others.map((draft) => (
            <DraftCard
              key={draft.title + draft.body.slice(0, 40)}
              draft={draft}
              head={
                <span className="fs-draft-place">
                  <MessageSquareTextIcon size={14} aria-hidden="true" />
                  <b>{draft.title || "Summary"}</b>
                </span>
              }
            />
          ))}
        </ul>
      ) : null}
      <h2 className="fs-draft-title">{plural(comments.length, "comment")} on the code</h2>
      <ul className="fs-drafts">
        {comments.map((draft) => {
          const place = draft.place as DraftPlace
          return (
            <DraftCard
              key={placeWords(place) + draft.body.slice(0, 40)}
              draft={draft}
              head={
                <span className="fs-draft-place">
                  <FileCodeIcon size={14} aria-hidden="true" />
                  <code>{placeWords(place)}</code>
                  {draft.title ? <span>{draft.title}</span> : null}
                </span>
              }
            >
              <PlaceLines task={task} place={place} api={api} />
            </DraftCard>
          )
        })}
      </ul>
    </>
  )
}
