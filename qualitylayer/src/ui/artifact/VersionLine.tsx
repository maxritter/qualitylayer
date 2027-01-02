// The slim line under the bar: an older version and what can be done with it, or the two that are compared.

import {
  ArrowRightIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns2Icon,
  HistoryIcon,
  RotateCcwIcon,
  SquareSplitHorizontalIcon,
  XIcon,
} from "lucide-react"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { changeWords } from "../../core/artifact/version-changes.ts"
import { Segmented } from "../Segmented.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import type { Compare } from "./use-compare.ts"

export function OlderLine({ viewer, version }: { viewer: ArtifactViewer; version: number }) {
  const { versions } = viewer
  const { newest = version, can } = versions
  const row = versions.list.find((each) => each.version === version)
  return (
    <div className="av-line" role="status">
      <HistoryIcon size={15} aria-hidden="true" />
      <b>
        Version {version} of {newest}, {viewer.versions.timeOf(version)}
      </b>
      <span className="av-quiet">
        {row?.title} · read-only
        {row?.bare ? " · its styles and pictures are today’s" : ""}
      </span>
      <span className="av-gap" />
      <button
        type="button"
        className="q-btn sm"
        onClick={() => viewer.compareVersions(version, newest)}
      >
        <Columns2Icon size={14} aria-hidden="true" />
        Compare with version {newest}
      </button>
      {can ? (
        <button type="button" className="q-btn sm" onClick={() => void versions.use(version)}>
          <RotateCcwIcon size={14} aria-hidden="true" />
          Use this version
        </button>
      ) : null}
      <button type="button" className="q-btn sm ghost" onClick={versions.reset}>
        Back to version {newest}
      </button>
    </div>
  )
}

function PickVersion({
  viewer,
  side,
  value,
  other,
}: {
  viewer: ArtifactViewer
  side: "from" | "to"
  value: number
  other: number
}) {
  const { list, newest, base, compare } = viewer.versions
  return (
    <Select
      value={String(value)}
      onValueChange={(next) =>
        side === "from" ? compare(Number(next), other) : compare(other, Number(next))
      }
    >
      <SelectTrigger
        size="sm"
        aria-label={side === "from" ? "Before" : "After"}
        className="av-side"
      >
        <SelectValue>{viewer.versions.nameOf(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent className="av-sides" align="start" alignItemWithTrigger={false}>
        {list.map(({ version }) => (
          <SelectItem key={version} value={String(version)} disabled={version === other}>
            <span>
              {`v${version}`}
              <span className="av-quiet">
                {viewer.versions.timeOf(version)}
                {version === newest ? " · Current" : ""}
              </span>
            </span>
          </SelectItem>
        ))}
        {base ? (
          <SelectItem value="0" disabled={other === 0}>
            {base.label}
          </SelectItem>
        ) : null}
      </SelectContent>
    </Select>
  )
}

/** What the reader is at, or why there is nothing to step through. */
function wordsOf(viewer: ArtifactViewer, { changes, at, same, from, to }: Compare): string {
  const now = changes[at]
  if (now) return changeWords(now, to)
  if (!same) return ""
  const text = (version: number) =>
    viewer.versions.list.find((each) => each.version === version)?.revision
  return text(from) === text(to) ? "These two are the same page" : "Every section is the same"
}

export function CompareLine({ viewer, compare }: { viewer: ArtifactViewer; compare: Compare }) {
  const { versions } = viewer
  const { from, to, look, changes, at, go: onGo } = compare
  const words = wordsOf(viewer, compare)
  return (
    <div className="av-line" role="toolbar" aria-label="Compare versions">
      <PickVersion viewer={viewer} side="from" value={from} other={to} />
      <ArrowRightIcon size={14} aria-hidden="true" />
      <PickVersion viewer={viewer} side="to" value={to} other={from} />
      <Segmented
        size="md"
        label="How to compare"
        value={look}
        options={[
          { id: "side", label: "Side by side", icon: <Columns2Icon /> },
          { id: "slider", label: "Slider", icon: <SquareSplitHorizontalIcon /> },
        ]}
        onChange={(next) => versions.compare(from, to, next)}
      />
      <span className="av-gap" />
      <span className="av-quiet" title={words} aria-live="polite">
        {words}
      </span>
      <span className="av-step">
        <button
          type="button"
          className="tb-ic"
          aria-label="Previous change"
          title="Previous change"
          disabled={at <= 0}
          onClick={() => onGo(at - 1)}
        >
          <ChevronLeftIcon size={16} aria-hidden="true" />
        </button>
        <output>{changes.length > 0 ? `${at + 1} of ${changes.length}` : "0"}</output>
        <button
          type="button"
          className="tb-ic"
          aria-label="Next change"
          title="Next change"
          disabled={at >= changes.length - 1}
          onClick={() => onGo(at + 1)}
        >
          <ChevronRightIcon size={16} aria-hidden="true" />
        </button>
      </span>
      <button type="button" className="q-btn sm ghost" onClick={versions.close}>
        <XIcon size={14} aria-hidden="true" />
        Close
      </button>
    </div>
  )
}
