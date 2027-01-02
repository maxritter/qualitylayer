// How the page on the screen is looked at: two versions of it, its comments, and one View button for its
// width, zoom and theme and for full screen.

import {
  Columns2Icon,
  MaximizeIcon,
  MessageSquareIcon,
  MonitorIcon,
  MoonIcon,
  PencilRulerIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SunIcon,
  TabletIcon,
} from "lucide-react"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Segmented } from "../Segmented.tsx"
import { ZoomTools } from "./ArtifactBarTools.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import "./review-tools.css"

type View = ArtifactViewer["view"]
const WIDTHS = { desktop: "desktop", tablet: 768, phone: 390 } as const
type Width = keyof typeof WIDTHS | "custom"
const SIZES = [
  {
    id: "desktop",
    label: "Desktop",
    icon: <MonitorIcon />,
    hint: "As wide as the page is drawn for",
  },
  { id: "tablet", label: "Tablet", icon: <TabletIcon />, hint: "768 px" },
  { id: "phone", label: "Phone", icon: <SmartphoneIcon />, hint: "390 px" },
  { id: "custom", label: "Another width", icon: <PencilRulerIcon />, hint: "Another width" },
] satisfies { id: Width; label: string; icon: React.ReactNode; hint: string }[]
const THEMES = [
  { id: "light" as const, label: "Light", icon: <SunIcon /> },
  { id: "dark" as const, label: "Dark", icon: <MoonIcon /> },
]

function WidthRow({ view }: { view: View }) {
  const { viewport } = view
  const preset = (["desktop", "tablet", "phone"] as const).find((id) => WIDTHS[id] === viewport)
  const [own, setOwn] = useState(preset === undefined)
  return (
    <>
      <span>Width</span>
      <div className="ar-width">
        {own ? (
          <label>
            <input
              type="number"
              aria-label="Width in pixels"
              min={240}
              max={3840}
              defaultValue={typeof viewport === "number" ? viewport : Math.round(view.width)}
              onChange={({ currentTarget }) => {
                if (currentTarget.validity.valid && currentTarget.value !== "")
                  view.onViewport(Number(currentTarget.value))
              }}
            />{" "}
            px
          </label>
        ) : null}
        <Segmented
          size="md"
          label="Width"
          iconOnly
          value={own ? "custom" : (preset ?? "custom")}
          options={SIZES}
          onChange={(next) => {
            setOwn(next === "custom")
            if (next !== "custom") view.onViewport(WIDTHS[next])
          }}
        />
      </div>
    </>
  )
}

function ViewButton({
  view,
  onFullScreen,
}: {
  view: View
  onFullScreen: (() => void) | undefined
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="ar-action"
        data-testid="artifact-view"
        title="Width, zoom and theme"
      >
        <SlidersHorizontalIcon size={15} aria-hidden="true" />
        <span className="ar-label">View</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="ar-view" aria-label="View">
        <WidthRow view={view} />
        <span>Zoom</span>
        <ZoomTools zoom={view.zoom} scale={view.scale} onStep={view.step} onZoom={view.showZoom} />
        <span>Page theme</span>
        <Segmented
          size="md"
          label="Page theme"
          value={view.theme}
          options={THEMES}
          onChange={view.setTheme}
        />
        {onFullScreen ? (
          <>
            <span>Full screen</span>
            <button
              type="button"
              className="tb-ic"
              aria-label="Full screen"
              title="Full screen · F"
              onClick={() => {
                setOpen(false)
                onFullScreen()
              }}
            >
              <MaximizeIcon size={15} aria-hidden="true" />
            </button>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

export function ReviewTools({
  viewer,
  onFullScreen,
}: {
  viewer: ArtifactViewer
  onFullScreen: (() => void) | undefined
}) {
  const { review, versions, view } = viewer
  const { newest, comparing } = versions
  const comparable = newest !== undefined && versions.besides(newest) !== undefined
  return (
    <div className="ar-tools">
      {newest === undefined ? null : (
        <button
          className="ar-action ar-compare"
          type="button"
          title={comparable ? "Compare two versions" : "There is one version so far"}
          data-testid="artifact-compare"
          aria-pressed={comparing !== undefined}
          disabled={!comparable}
          onClick={comparing ? versions.close : viewer.compareDefault}
        >
          <Columns2Icon size={15} aria-hidden="true" />
          <span className="ar-label">Compare</span>
        </button>
      )}
      {review.available ? (
        <button
          className="ar-action"
          type="button"
          aria-label={`Comments, ${review.count} open`}
          title="Comments"
          ref={review.button}
          data-testid="artifact-comments"
          aria-pressed={review.open}
          onClick={() => {
            versions.close()
            review.toggle()
          }}
        >
          <MessageSquareIcon size={15} aria-hidden="true" />
          <span className="ar-label">Comments</span>
          {review.count > 0 ? review.count : null}
        </button>
      ) : null}
      <ViewButton view={view} onFullScreen={onFullScreen} />
    </div>
  )
}
