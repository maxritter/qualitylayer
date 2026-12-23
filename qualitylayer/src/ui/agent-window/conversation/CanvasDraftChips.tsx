import { XIcon } from "lucide-react"
import type { CanvasRequest } from "../../../core/artifact/canvas-assignment-types.ts"
import "./context-draft.css"

export function CanvasDraftChips({
  canvas,
  disabled,
  onChange,
}: {
  canvas: CanvasRequest
  disabled?: boolean
  onChange(next: CanvasRequest): void
}) {
  const items = [
    ...canvas.targets.map((target, index) => ({
      key: `${target.frame}:${target.element ?? ""}`,
      label:
        target.label ||
        target.element ||
        (target.frame === "main" ? "Main frame" : `Frame ${target.frame.slice(0, 8)}`),
      remove: () => onChange({ ...canvas, targets: canvas.targets.filter((_, i) => i !== index) }),
    })),
    ...(canvas.references ?? []).map((reference, index) => ({
      key: `reference:${reference.frame}`,
      label:
        reference.label ||
        (canvas.references?.length === 1 ? "Image reference" : `Image reference ${index + 1}`),
      remove: () =>
        onChange({ ...canvas, references: canvas.references?.filter((_, i) => i !== index) }),
    })),
  ]
  if (!items.length) return null
  return (
    <fieldset className="cv-canvas-chips" aria-label="Canvas targets and references">
      {items.map(({ key, label, remove }) => (
        <button
          key={key}
          type="button"
          className="q-btn quiet sm"
          disabled={disabled}
          onClick={remove}
          aria-label={`Remove ${label} from this request`}
        >
          {label}
          <XIcon size={12} aria-hidden="true" />
        </button>
      ))}
    </fieldset>
  )
}
