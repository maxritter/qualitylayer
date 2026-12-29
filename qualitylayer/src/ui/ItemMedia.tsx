// The thing an item is about, drawn under it: the question's choices, a prompt to copy or a picture
// the checks saved.

import { CheckIcon } from "lucide-react"
import type { ItemMedia as Media } from "../core/items.ts"
import type { Evidence } from "./api.ts"
import { Screenshot } from "./item-media-screenshot.tsx"

/** The agent's question: the choices, the recommended one marked, nothing to press. */
function Choices({ media }: { media: Extract<Media, { kind: "choices" }> }) {
  return (
    <div data-testid="question-choices">
      <div className="q-opts">
        {media.choices.map((choice) => (
          <div
            key={choice.label}
            className={`q-opt${choice.recommended === true ? " rec" : ""}`}
            data-recommended={choice.recommended === true ? "true" : undefined}
          >
            <span className="r" aria-hidden="true" />
            <b>
              {choice.label}
              {choice.recommended === true ? " · recommended" : ""}
            </b>
            {choice.detail !== undefined ? <span className="d">{choice.detail}</span> : null}
          </div>
        ))}
      </div>
      <div className="q-where">
        <span className="q-chosen" data-testid="question-waiting">
          <CheckIcon className="size-3" aria-hidden="true" />
          Waiting for your answer
        </span>
        <span>The question and your answer stay here as a record.</span>
      </div>
    </div>
  )
}

export function ItemMedia({
  media,
  loadEvidence,
}: {
  media: Media
  loadEvidence?: (name: string) => Promise<Evidence>
}) {
  if (media.kind === "choices") return <Choices media={media} />
  if (media.kind === "screenshot") return <Screenshot media={media} load={loadEvidence} />
  return (
    <div className="q-prompt" data-testid="item-prompt">
      {media.text}
    </div>
  )
}
