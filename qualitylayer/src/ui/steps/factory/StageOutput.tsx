// What a factory's own stage wrote, and the person's words when they sent it back: the same on the
// stage's page and in its fold on the final review.

import { MessageSquareIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { StageAttemptRecord } from "../../../factory-contracts.ts"
import { MarkdownPreview } from "../../shell/MarkdownPreview.tsx"
import { settledGates } from "./stage-words.ts"

export function StageOutput({
  attempt,
  children,
}: {
  attempt: StageAttemptRecord | undefined
  /** Another drawing of what the stage wrote (a review's drafts), in place of its text. */
  children?: ReactNode
}) {
  const remarks = settledGates(attempt).flatMap((gate) => gate.remark ?? [])
  return (
    <>
      {remarks.map((remark) => (
        <p key={remark} className="fs-remark">
          <MessageSquareIcon size={14} aria-hidden="true" />
          <span>
            <b>You asked for changes.</b> {remark}
          </span>
        </p>
      ))}
      {children ??
        (attempt?.output ? (
          <div className="fs-output">
            <MarkdownPreview text={attempt.output} />
          </div>
        ) : null)}
    </>
  )
}
