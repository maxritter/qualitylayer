// The head of the open field: the code or text it asks about, or the marked places of an artifact.

import { BotIcon, PlusIcon, XIcon } from "lucide-react"
import { clip, type QuickAskMark } from "./store.ts"

/** An artifact place: the other places by number, then the path, each part a button that widens to it. */
function PlaceHead({ mark, onClose }: { mark: QuickAskMark; onClose: () => void }) {
  const path = mark.path ?? []
  const others = mark.others ?? []
  const shown = path.slice(-4)
  const skipped = path.length - shown.length
  return (
    <div className="qa-head qa-places">
      {others.length ? (
        <div className="qa-others">
          {others.map((other, index) => (
            <span key={other.key} className="qa-place-other">
              <span className="qa-num">{index + 1}</span>
              <span className="qa-other-name">{other.name}</span>
              <button
                type="button"
                className="qa-x sm"
                aria-label={`Remove ${other.name}`}
                onClick={other.onRemove}
              >
                <XIcon size={11} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <div className="qa-here">
        <nav className="qa-path" aria-label="Path of the selected place">
          {others.length ? <span className="qa-num">{others.length + 1}</span> : null}
          {shown.map((name, index) =>
            index === shown.length - 1 ? (
              <b key="here" aria-current="true" title={name}>
                {name}
              </b>
            ) : (
              <span key={shown.slice(0, index + 1).join(" › ")} className="qa-crumb">
                {mark.onWiden ? (
                  <button
                    type="button"
                    title={`Select ${name}`}
                    onClick={() => mark.onWiden?.(index + skipped)}
                  >
                    {name.replace(/^[A-Z][a-z]+ · /, "")}
                  </button>
                ) : (
                  <span className="qa-crumb-text" title={name}>
                    {name.replace(/^[A-Z][a-z]+ · /, "")}
                  </span>
                )}
                <span aria-hidden="true">›</span>
              </span>
            ),
          )}
        </nav>
        {mark.onAddPlace && others.length < 11 ? (
          <button
            type="button"
            className="qa-x qa-add"
            aria-label="Add a place"
            aria-pressed={mark.adding === true}
            title="Add a place · or Shift-click"
            onClick={mark.onAddPlace}
          >
            <PlusIcon size={13} aria-hidden="true" />
          </button>
        ) : null}
        <button type="button" className="qa-x" aria-label="Close · Esc" onClick={onClose}>
          <XIcon size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function FieldHead({ mark, onClose }: { mark: QuickAskMark; onClose: () => void }) {
  if (mark.path?.length) return <PlaceHead mark={mark} onClose={onClose} />
  return (
    <div className="qa-head">
      <BotIcon size={14} aria-hidden="true" />
      <b>{mark.place}</b>
      <q className={mark.kind === "code" ? "code" : undefined}>
        {clip(mark.quote.split("\n")[0] ?? "", 90)}
      </q>
      <button type="button" className="qa-x" aria-label="Close · Esc" onClick={onClose}>
        <XIcon size={14} aria-hidden="true" />
      </button>
    </div>
  )
}
