// What an artifact's bar holds for the page that is open: how large and in which theme it is drawn, Edit
// and Share. The same in the Library's one row and in a task's second one; zoom and theme stay while the
// page is edited.

import { MessageSquareIcon, MinusIcon, MoonIcon, PencilIcon, PlusIcon, SunIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import "../shell/task-bar.css"
import "./artifact-bar.css"

export type ZoomToolsProps = {
  zoom: "fit" | number
  /** How large it is drawn now, whatever was chosen. */
  scale: number
  onStep: (by: 1 | -1) => void
  onZoom: (zoom: "fit" | number) => void
}

export function ZoomTools({ zoom, scale, onStep, onZoom }: ZoomToolsProps) {
  const fits = zoom === "fit"
  const now = `${Math.round(scale * 100)}%`
  const next = fits ? "Show it at 100%" : "Fit the width · 0"
  return (
    <fieldset className="tb-zoom" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" title="Zoom out · −" onClick={() => onStep(-1)}>
        <MinusIcon size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="tb-pct"
        aria-label={`${fits ? `Fits the width, ${now}` : now}. ${next}`}
        title={next}
        data-testid="artifact-zoom"
        onClick={() => onZoom(fits ? 1 : "fit")}
      >
        {fits ? "Fit" : now}
      </button>
      <button type="button" aria-label="Zoom in" title="Zoom in · +" onClick={() => onStep(1)}>
        <PlusIcon size={14} aria-hidden="true" />
      </button>
    </fieldset>
  )
}

export function ThemeTool({
  theme,
  differs,
  onTheme,
}: {
  theme: "light" | "dark"
  /** The page is shown in another theme than the App. */
  differs: boolean
  onTheme: (next: "light" | "dark") => void
}) {
  const dark = theme === "dark"
  const label = dark ? "Dark page. Switch to light" : "Light page. Switch to dark"
  const Icon = dark ? MoonIcon : SunIcon
  return (
    <button
      type="button"
      className="tb-ic ab-theme"
      aria-label={label}
      title={differs ? `${label}. The App is ${dark ? "light" : "dark"}` : label}
      data-differs={differs || undefined}
      data-testid="artifact-theme"
      onClick={() => onTheme(dark ? "light" : "dark")}
    >
      <Icon size={15} aria-hidden="true" />
    </button>
  )
}

/** The one way into the page: type on it, or say what should change. Only words where nobody may type. */
export function EditDoor({
  commentsOnly,
  pressed,
  onStart,
}: {
  commentsOnly: boolean
  pressed?: boolean
  onStart: () => void
}) {
  const [label, title] = commentsOnly
    ? ["Comment", "Comment: tell the agent what to change"]
    : ["Edit", "Edit: rewrite it, or tell the agent what to change"]
  const Icon = commentsOnly ? MessageSquareIcon : PencilIcon
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={label}
      aria-pressed={pressed}
      title={title}
      data-testid="artifact-edit"
      onClick={onStart}
    >
      <Icon size={14} aria-hidden="true" />
      <span className="tb-w2">{label}</span>
    </Button>
  )
}

export const PageTools = ({ children }: { children: ReactNode }) => (
  <span className="tb-tools">{children}</span>
)
export const Divider = () => <span className="tb-sep" aria-hidden="true" />
