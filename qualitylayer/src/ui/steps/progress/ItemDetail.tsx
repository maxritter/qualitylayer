// What a row of the list opens to: what was found, what was said, or the parts it is made of.

import { useState } from "react"
import type { QlCheckFinding } from "../../../factory-contracts.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { CheckReceipt } from "./CheckReceipt.tsx"
import type { StageItemDetail, StageItemPart, StageItemState } from "./items.ts"

const MARK = {
  waiting: "todo",
  working: "agent",
  done: "done",
  fixing: "todo",
  failed: "stop",
  "not-needed": "quiet",
  "not-run": "quiet",
} as const satisfies Record<StageItemState, string>

/** What a mark alone does not say. */
const WORD: Partial<Record<StageItemState, string>> = {
  fixing: "being fixed",
  failed: "failed",
  "not-run": "not run",
}

function Parts({ parts }: { parts: readonly StageItemPart[] }) {
  return (
    <ul className="sl-parts">
      {parts.map(({ key, title, state, line }) => (
        <li key={key} data-state={state} data-testid="stage-item-part">
          <WhoMark who={MARK[state]} running={state === "working"} label={state} />
          <span>
            <InlineMarkdown text={title} />
            {line ? (
              <span className="sl-line" role="status">
                {line}
              </span>
            ) : null}
          </span>
          {WORD[state] ? <small>{WORD[state]}</small> : null}
        </li>
      ))}
    </ul>
  )
}

/** A finding's place in the code; a finding without a line names the file alone. */
function placeOf({ file, startLine }: QlCheckFinding): string | null {
  if (!file) return null
  return typeof startLine === "number" ? `${file}:${startLine}` : file
}

function Findings({ findings }: { findings: readonly QlCheckFinding[] }) {
  return (
    <ul className="sl-findings">
      {findings.map((finding) => {
        const place = placeOf(finding)
        return (
          <li key={finding.id}>
            <span>{finding.message}</span>
            <small>
              {finding.severity}
              {place ? <code>{place}</code> : null}
            </small>
          </li>
        )
      })}
    </ul>
  )
}

function Action({ label, run }: NonNullable<StageItemDetail["action"]>) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setError(null)
    try {
      await run()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That did not go through. Try again.")
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="sl-action">
      <button type="button" className="q-btn sm" disabled={busy} onClick={() => void go()}>
        {label}
      </button>
      {error === null ? null : <span role="alert">{error}</span>}
    </div>
  )
}

export function ItemDetail({ detail }: { detail: StageItemDetail }) {
  const { text, parts, findings, output, receipt, link, action } = detail
  return (
    <>
      {text?.split("\n\n").map((words) => (
        <p key={words}>
          <InlineMarkdown text={words} />
        </p>
      ))}
      {parts && parts.length > 0 ? <Parts parts={parts} /> : null}
      {findings && findings.length > 0 ? <Findings findings={findings} /> : null}
      {output ? <pre className="sl-output">{output}</pre> : null}
      {receipt ? <CheckReceipt receipt={receipt} /> : null}
      {link ? (
        <a className="q-link" href={link.href} target="_blank" rel="noreferrer">
          {link.label}
        </a>
      ) : null}
      {action ? <Action {...action} /> : null}
    </>
  )
}
