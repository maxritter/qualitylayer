// What stands in place of a page that shows nothing, in every frame of the App: never a silent white area.

import { CircleAlertIcon } from "lucide-react"
import type { MouseEvent } from "react"
import { FailedCard } from "../kit/LoadingState.tsx"
import { keepDraft } from "../quick-ask/store.ts"
import type { ArtifactMark } from "./ArtifactPageFrame.tsx"
import type { PageTheme, PageTrouble } from "./page-watch.ts"
import "./blank-page.css"

const NAME = { light: "Light", dark: "Dark" } as const

const titleOf = ({ theme, other }: PageTrouble) =>
  `This page shows nothing${theme !== undefined && other !== undefined ? ` in ${NAME[theme]}` : ""}`

function whyOf({ other, error, silent }: PageTrouble): string {
  if (silent) return "It did not finish loading."
  if (error !== undefined) return `Its script failed: ${error}`
  return other === undefined
    ? "Its content is hidden or was never drawn."
    : `Its own styles hide it here. It shows in ${NAME[other]}.`
}

/** The request as the person can send it, with what the agent needs to find the cause. */
export function fixWords(trouble: PageTrouble): string {
  const where = trouble.other === undefined ? "" : ` in the ${trouble.theme} theme`
  const why = trouble.cause ?? (trouble.silent || trouble.error ? whyOf(trouble) : "")
  return `This page shows nothing${where}. Make its content visible.${why && ` Cause: ${why}`}`
}

export type BlankPageProps = {
  trouble: PageTrouble
  size: { width: number | string; height: number | string }
  /** `line`: only the words, for a small picture of the page. */
  look?: "card" | "line"
  onTheme: (theme: PageTheme) => void
  onRetry: () => void
  /** Opens the field that asks the page's agent; absent where nobody takes the words. */
  onAsk?: ((mark: ArtifactMark) => void) | undefined
}

export function BlankPage({
  trouble,
  size,
  look = "card",
  onTheme,
  onRetry,
  onAsk,
}: BlankPageProps) {
  const title = titleOf(trouble)
  const { other } = trouble
  if (look === "line")
    return (
      <span className="dg-blank dg-blank-line" role="status" style={size} data-testid="blank-page">
        <CircleAlertIcon size={14} aria-hidden="true" />
        {title}
      </span>
    )
  const ask = (event: MouseEvent<HTMLButtonElement>) => {
    const { left: x, top: y, width, height } = event.currentTarget.getBoundingClientRect()
    keepDraft(fixWords(trouble), [])
    onAsk?.({ mark: "spot", x: 0, y: 0, quote: title, boxes: [{ x, y, width, height }] })
  }
  return (
    <div className="dg-blank" style={size} data-testid="blank-page">
      <FailedCard title={title} why={whyOf(trouble)}>
        {other === undefined ? (
          <button type="button" className="q-btn primary" onClick={onRetry}>
            Try again
          </button>
        ) : (
          <button type="button" className="q-btn primary" onClick={() => onTheme(other)}>
            Show it in {NAME[other]}
          </button>
        )}
        {onAsk ? (
          <button type="button" className="q-btn quiet" onClick={ask}>
            Ask the agent to fix it
          </button>
        ) : null}
      </FailedCard>
    </div>
  )
}
