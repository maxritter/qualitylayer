// The parts that only show something: no value to change, at most one link to follow.

import type { ReactNode } from "react"
import { Badge } from "../components/ui/badge.tsx"
import {
  type ComponentPartProps,
  DesignButton,
  DesignIcon,
  isDisabled,
  linked,
  listOf,
  numberOf,
  partLabel,
  positioned,
  print,
  sequence,
} from "./project-component-parts.tsx"
import { StarterComposite } from "./project-component-starters.tsx"

const BADGE_TONES = ["secondary", "destructive", "outline"] as const
const TEXT_SIZES = new Set(["xs", "sm", "base", "lg", "xl", "2xl"])
const ICON_PIXELS = new Map([
  ["sm", 14],
  ["lg", 24],
])

function ButtonPart(input: ComponentPartProps) {
  const { part, fidelity, press } = input
  const { props, variant, state } = part
  return (
    <DesignButton
      label={partLabel(part)}
      icon={print(props.icon)}
      variant={fidelity !== "high" && variant === "default" ? "outline" : variant}
      className={props.fullWidth === true ? "ql-pc-full" : ""}
      disabled={isDisabled(part)}
      busy={state === "loading"}
      link={linked(input)}
      onClick={() => press()}
    />
  )
}

/** A card's second line: its words, or a bar in a wireframe. */
export function CardDetail({ part, fidelity }: Pick<ComponentPartProps, "part" | "fidelity">) {
  const { description, meta, total } = part.props
  if (fidelity === "low" && description) return <span className="ql-des-bar-line" />
  return <small>{print(description ?? meta ?? total)}</small>
}

function CardTitle({ part, press }: Pick<ComponentPartProps, "part" | "press">) {
  const label = partLabel(part)
  if (!label) return null
  if (!part.link) return <strong>{label}</strong>
  return (
    <button className="ql-pc-text-button" type="button" onClick={() => press()}>
      {label}
    </button>
  )
}

function CardPart({ part, fidelity, children, slots, press }: ComponentPartProps) {
  return (
    <article className="ql-des-card">
      <CardTitle part={part} press={press} />
      <CardDetail part={part} fidelity={fidelity} />
      {children}
      {slots.content}
      {slots.footer && <footer>{slots.footer}</footer>}
    </article>
  )
}

function BadgePart({ part }: ComponentPartProps) {
  const tone = BADGE_TONES.find((candidate) => candidate === part.variant) ?? "default"
  return <Badge variant={tone}>{partLabel(part)}</Badge>
}

function TextPart({ part: { props } }: ComponentPartProps) {
  const size = print(props.size, "base")
  return (
    <div className="ql-pc-text" data-size={TEXT_SIZES.has(size) ? size : "base"}>
      {print(props.text)}
    </div>
  )
}

function LabelPart({ part }: ComponentPartProps) {
  return <span className="ql-pc-label">{print(part.props.text)}</span>
}

function AvatarPart({ part: { props } }: ComponentPartProps) {
  const name = print(props.name)
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? "")
    .join("")
    .toUpperCase()
  return (
    <span className="ql-pc-avatar" data-size={print(props.size, "md")} role="img" aria-label={name}>
      {initials}
    </span>
  )
}

function AspectRatioPart({ part }: ComponentPartProps) {
  const label = partLabel(part)
  const [width, height] = print(part.props.ratio, "16:9").split(/[:/]/)
  return (
    <div
      className="ql-pc-image"
      role="img"
      aria-label={label}
      style={{ aspectRatio: `${numberOf(width, 16, 1, 50)} / ${numberOf(height, 9, 1, 50)}` }}
    >
      <DesignIcon name="camera" />
      {label}
    </div>
  )
}

function IconPart({ part: { props } }: ComponentPartProps) {
  return (
    <DesignIcon
      name={print(props.name)}
      label={print(props.label) || undefined}
      size={ICON_PIXELS.get(print(props.size)) ?? 18}
    />
  )
}

function AlertPart({ part }: ComponentPartProps) {
  return (
    <div className="ql-pc-alert" role="alert" data-tone={part.variant}>
      <DesignIcon name={part.variant === "destructive" ? "circle-help" : "bell"} />
      <div>
        <strong>{partLabel(part)}</strong>
        <div>{print(part.props.description)}</div>
      </div>
    </div>
  )
}

function BreadcrumbPart(input: ComponentPartProps) {
  const { part, press } = input
  const crumbs = listOf(part.props.items)
  return (
    <nav className="ql-pc-crumbs" aria-label="Breadcrumb">
      <ol>
        {positioned(crumbs, "items").map(({ item, index, key }) => (
          <li key={key} aria-current={index === crumbs.length - 1 ? "page" : undefined}>
            {index > 0 && <span aria-hidden="true">/</span>}
            {linked(input, key) ? (
              <button className="ql-pc-text-button" type="button" onClick={() => press(key, item)}>
                {item}
              </button>
            ) : (
              item
            )}
          </li>
        ))}
      </ol>
    </nav>
  )
}

function FormPart({ part: { props }, children, slots }: ComponentPartProps) {
  const empty = !children && !slots.fields && !slots.actions
  return (
    <fieldset className="ql-pc-form">
      {props.title ? <legend>{print(props.title)}</legend> : null}
      {children}
      {slots.fields}
      {slots.actions && <div className="ql-pc-row">{slots.actions}</div>}
      {empty && <div className="ql-pc-area">Form fields</div>}
    </fieldset>
  )
}

function ProgressPart({ part: { props } }: ComponentPartProps) {
  return (
    <label className="ql-pc-fields">
      {print(props.label)}
      <progress
        aria-label={print(props.label, "Progress") || "Progress"}
        max={100}
        value={numberOf(props.value, 0, 0, 100)}
      />
    </label>
  )
}

function SeparatorPart({ part: { props } }: ComponentPartProps) {
  return (
    <div className="ql-pc-separator" data-orientation={print(props.orientation)}>
      {print(props.label)}
      <hr aria-orientation={props.orientation === "vertical" ? "vertical" : "horizontal"} />
    </div>
  )
}

function SkeletonPart({ part: { props } }: ComponentPartProps) {
  return (
    <div className="ql-pc-skeleton" data-shape={print(props.shape, "text")} aria-hidden="true">
      {sequence(numberOf(props.lines, 3, 1, 20)).map((line) => (
        <span key={line} className="ql-des-bar-line" />
      ))}
    </div>
  )
}

function SpinnerPart({ part }: ComponentPartProps) {
  return (
    <span role="status" className="ql-pc-row">
      <span aria-hidden="true" className="ql-pc-spinner" />
      {print(part.props.label) || <span className="sr-only">Loading</span>}
    </span>
  )
}

export const PICTORIAL_VIEWS: readonly (readonly [
  type: string,
  view: (input: ComponentPartProps) => ReactNode,
])[] = [
  // ProjectNode renders authored bodies first. Only the built-in starter parts reach here.
  ["composite", StarterComposite],
  ["Button", ButtonPart],
  ["Card", CardPart],
  ["Badge", BadgePart],
  ["Text", TextPart],
  ["Label", LabelPart],
  ["Avatar", AvatarPart],
  ["AspectRatio", AspectRatioPart],
  ["Icon", IconPart],
  ["Alert", AlertPart],
  ["Breadcrumb", BreadcrumbPart],
  ["Form", FormPart],
  ["Progress", ProgressPart],
  ["Separator", SeparatorPart],
  ["Skeleton", SkeletonPart],
  ["Spinner", SpinnerPart],
]
