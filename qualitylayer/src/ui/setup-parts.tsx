import { CheckIcon, CircleAlertIcon, CopyIcon, XIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import { Disclosure } from "./kit/Fold.tsx"

export const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** A row's leading mark: done (filled check), needs you (amber ring), optional (dashed ring) or failed. */
export type MarkState = "ok" | "you" | "opt" | "bad"

const MARK_SAYS: Record<MarkState, string> = {
  ok: "Done",
  you: "Needs you",
  opt: "Optional",
  bad: "Could not finish",
}

export function Mark({ state }: { state: MarkState }) {
  return (
    <span className={`n ${state}`}>
      {state === "ok" ? <CheckIcon className="size-3.5" aria-hidden="true" /> : null}
      {state === "bad" ? <XIcon className="size-3" aria-hidden="true" /> : null}
      <span className="sr-only">{MARK_SAYS[state]}</span>
    </span>
  )
}

/** Copy for a line of text: says Copied once it is on the clipboard, and offers a retry when refused. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [said, setSaid] = useState<"idle" | "copied" | "refused">("idle")
  return (
    <button
      type="button"
      className="q-btn quiet sm"
      onClick={() => void copyText(text).then((done) => setSaid(done ? "copied" : "refused"))}
    >
      <CopyIcon className="size-3.5" aria-hidden="true" />
      {said === "copied" ? "Copied" : said === "refused" ? "Copy again" : label}
    </button>
  )
}

/** The pieces between the backticks, each with where it starts; every second one is code. */
function codePieces(text: string) {
  let start = 0
  return text.split("`").map((part, at) => {
    const piece = { start, part, code: at % 2 === 1 }
    start += part.length + 1
    return piece
  })
}

/** Text with `code` in backticks drawn as code chips. */
export function WithCode({ text }: { text: string }) {
  return (
    <>
      {codePieces(text).map(({ start, part, code }) =>
        code ? <code key={start}>{part}</code> : <span key={start}>{part}</span>,
      )}
    </>
  )
}

/** Why something could not finish: one plain sentence, the move, and the raw words folded under Details. */
export type ProblemView = { title: string; move: string | null; detail: string | null }

export function Problem({ problem, children }: { problem: ProblemView; children?: ReactNode }) {
  return (
    <div className="q-onb-problem" role="alert" data-testid="setup-problem">
      <CircleAlertIcon className="size-4" aria-hidden="true" />
      <div>
        <b>{problem.title}</b>
        {problem.move !== null ? (
          <p>
            <WithCode text={problem.move} />
          </p>
        ) : null}
        {problem.detail !== null && problem.detail !== problem.title ? (
          <Disclosure className="q-onb-details" head="Details">
            <div className="q-onb-cmd">
              <code>{problem.detail}</code>
              <CopyButton text={problem.detail} />
            </div>
          </Disclosure>
        ) : null}
        {children}
      </div>
    </div>
  )
}
