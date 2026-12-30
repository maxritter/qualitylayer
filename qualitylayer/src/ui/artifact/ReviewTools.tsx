import {
  ChevronDownIcon,
  Columns2Icon,
  MessageSquareIcon,
  MonitorIcon,
  SmartphoneIcon,
  TabletIcon,
} from "lucide-react"
import { useRef, useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ThemeTool, ZoomTools } from "./ArtifactBarTools.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import "./review-tools.css"

type View = ArtifactViewer["view"]
const sizes = [
  ["Desktop", "desktop", MonitorIcon],
  ["Tablet", 768, TabletIcon],
  ["Phone", 390, SmartphoneIcon],
] as const

function Look({ view }: { view: View }) {
  return (
    <>
      <ZoomTools zoom={view.zoom} scale={view.scale} onStep={view.step} onZoom={view.showZoom} />
      <ThemeTool theme={view.theme} differs={view.themeDiffers} onTheme={view.setTheme} />
    </>
  )
}

function WidthPicker({ view }: { view: View }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const [includeLook, include] = useState(false)
  const { viewport } = view
  const preset = sizes.find(([, value]) => value === viewport)
  const Icon = preset?.[2] ?? MonitorIcon
  const label = preset?.[0] ?? `${viewport} px`
  const show = (next: View["viewport"]) => {
    view.onViewport(next)
    setOpen(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) include(!trigger.current?.nextElementSibling?.getClientRects().length)
        setOpen(next)
      }}
    >
      <PopoverTrigger
        ref={trigger}
        className="ar-action"
        data-testid="artifact-width"
        aria-label={`Preview width: ${label}`}
        title={`Preview width: ${label}`}
      >
        <Icon size={15} aria-hidden="true" />
        <span className="ar-label">{label}</span>
        <ChevronDownIcon size={12} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="ar-width" aria-label="Preview width">
        {sizes.map(([name, value, Device]) => (
          <button
            type="button"
            className="ar-action"
            key={name}
            aria-pressed={value === viewport}
            onClick={() => show(value)}
          >
            <Device size={15} aria-hidden="true" />
            {name}
            <span>{value === "desktop" ? "Page width" : `${value} px`}</span>
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            show(Number(new FormData(e.currentTarget).get("width")))
          }}
        >
          <label>
            Custom{" "}
            <input
              type="number"
              required
              name="width"
              min={240}
              max={3840}
              defaultValue={
                typeof viewport === "number" ? viewport : Math.min(3840, Math.max(240, view.width))
              }
            />{" "}
            px
          </label>
          <button type="submit" className="q-btn sm">
            Apply
          </button>
        </form>
        {includeLook ? (
          <div className="ar-look">
            <Look view={view} />
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export function ReviewTools({ viewer }: { viewer: ArtifactViewer }) {
  const { review, comparison, view } = viewer
  const label = comparison.open ? "Exit compare" : `Compare with last visit · ${comparison.label}`
  return (
    <div className="ar-tools">
      {comparison.available ? (
        <button
          className="ar-action"
          type="button"
          title={label}
          aria-label={label}
          data-testid="artifact-compare"
          aria-pressed={comparison.open}
          onClick={comparison.toggle}
        >
          <Columns2Icon size={15} aria-hidden="true" />
          <span className="ar-label">
            {comparison.open ? "Exit compare" : `Compare ${comparison.label}`}
          </span>
        </button>
      ) : null}
      {review.available ? (
        <button
          className="ar-action"
          type="button"
          aria-label={`Comments, ${review.count} to review`}
          title="Comments"
          ref={review.button}
          data-testid="artifact-comments"
          aria-pressed={review.open}
          onClick={() => {
            viewer.setManaging(false)
            review.toggle()
          }}
        >
          <MessageSquareIcon size={15} aria-hidden="true" />
          <span className="ar-label">Comments</span>
          {review.count > 0 ? review.count : null}
        </button>
      ) : null}
      <WidthPicker view={view} />
      <div className="ar-look">
        <Look view={view} />
      </div>
    </div>
  )
}
