import { ClipboardIcon, CopyIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { Item } from "../../core/items.ts"
import type { TaskDetail } from "../api.ts"
import { WhoMark } from "../kit/WhoMark.tsx"
import { InlineMarkdown } from "../reader/DocReader.tsx"
import { DocumentRow } from "./DocumentRow.tsx"

/**
 * A change handed back as too small (layout A, like the question card): one header line, the request as the
 * title, why, the ready prompt, and the two ways on. The task is closed, so the card is a quiet record, never
 * a claim on the person's turn. The Plan folds to one row (`onRead`), so the prompt is not shown twice.
 */
export function HandedBack({
  item,
  task,
  onCopy,
  media,
  onRead,
  file,
}: {
  item: Item
  task: TaskDetail
  onCopy: (text: string, note: string) => void
  media: ReactNode
  /** Opens the Plan in the Reader; without it the card is alone. */
  onRead?: (() => void) | undefined
  file?: string | undefined
}) {
  const hand = task.handedBack
  const prompt = item.media?.kind === "prompt" ? item.media.text : ""
  // Starting the task anyway is a word to the agent: the App never starts one.
  const anyway = `Using QualityLayer, plan a ${task.type === "bugfix" ? "bug fix" : "feature"}: ${hand?.words ?? item.what}`
  return (
    <>
      <section className="qbc qbc-hb" aria-label="Handed back" data-testid="handed-back">
        <header className="qbc-top">
          <span className="qbc-yt done">
            <WhoMark who="done" />
            Handed back
          </span>
          <span className="bq-t">Closed without a Plan</span>
        </header>
        <div className="qbc-question">
          <h2>
            <InlineMarkdown text={item.what} />
          </h2>
          {item.why !== undefined && item.why !== item.what ? (
            <p className="qbc-why">{item.why}</p>
          ) : null}
          {prompt !== "" ? (
            <div className="qbc-hbp">
              <span className="qbc-hbl">
                <ClipboardIcon aria-hidden="true" />
                Ready prompt
              </span>
              {media ?? (
                <pre className="qbc-hbc" data-testid="handback-prompt">
                  <code>{prompt}</code>
                </pre>
              )}
            </div>
          ) : null}
          <div className="qbc-help">
            {prompt !== "" ? (
              <button
                type="button"
                className="q-btn primary sm"
                onClick={() => onCopy(prompt, "Copied. Paste it into your agent.")}
              >
                <CopyIcon aria-hidden="true" />
                Copy the prompt
              </button>
            ) : null}
            <button
              type="button"
              className="q-btn quiet sm"
              title="Copies the request that starts this as a task; paste it into your agent"
              onClick={() =>
                onCopy(anyway, "Copied. Paste it into your agent and the task starts.")
              }
            >
              Plan it anyway
            </button>
          </div>
        </div>
      </section>
      {onRead !== undefined ? (
        <DocumentRow file={file} status="Handed back" read="Read it" onRead={onRead} />
      ) : null}
    </>
  )
}
