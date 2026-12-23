import { Badge } from "../components/ui/badge.tsx"
import type { ComponentPartProps } from "./project-component-parts.tsx"
import {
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

export function ProjectPictorial(input: ComponentPartProps) {
  const { part, fidelity, children, slots, press } = input
  const { props, component, variant, state } = part
  const label = partLabel(part)
  const crumbs = listOf(props.items)
  switch (component?.shadcn) {
    case "composite":
      // ProjectNode renders authored bodies first. Only the built-in starter parts reach here.
      return <StarterComposite {...input} />
    case "Button":
      return (
        <DesignButton
          label={label}
          icon={print(props.icon)}
          variant={fidelity !== "high" && variant === "default" ? "outline" : variant}
          className={props.fullWidth === true ? "ql-pc-full" : ""}
          disabled={isDisabled(part)}
          busy={state === "loading"}
          link={linked(input)}
          onClick={() => press()}
        />
      )
    case "Card":
      return (
        <article className="ql-des-card">
          {label &&
            (part.link ? (
              <button className="ql-pc-text-button" type="button" onClick={() => press()}>
                {label}
              </button>
            ) : (
              <strong>{label}</strong>
            ))}
          {fidelity === "low" && props.description ? (
            <span className="ql-des-bar-line" />
          ) : (
            <small>{print(props.description ?? props.meta ?? props.total)}</small>
          )}
          {children}
          {slots.content}
          {slots.footer && <footer>{slots.footer}</footer>}
        </article>
      )
    case "Badge": {
      const tone =
        variant === "secondary" || variant === "destructive" || variant === "outline"
          ? variant
          : "default"
      return <Badge variant={tone}>{label}</Badge>
    }
    case "Text": {
      const size = print(props.size, "base")
      const fontSize = ["xs", "sm", "base", "lg", "xl", "2xl"].includes(size) ? size : "base"
      return (
        <div className="ql-pc-text" data-size={fontSize}>
          {print(props.text)}
        </div>
      )
    }
    case "Label":
      return <span className="ql-pc-label">{print(props.text)}</span>
    case "Avatar": {
      const name = print(props.name)
      const initials = name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => [...word][0] ?? "")
        .join("")
        .toUpperCase()
      return (
        <span
          className="ql-pc-avatar"
          data-size={print(props.size, "md")}
          role="img"
          aria-label={name}
        >
          {initials}
        </span>
      )
    }
    case "AspectRatio": {
      const [width, height] = print(props.ratio, "16:9").split(/[:/]/)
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
    case "Icon": {
      const size = print(props.size)
      return (
        <DesignIcon
          name={print(props.name)}
          label={print(props.label) || undefined}
          size={size === "sm" ? 14 : size === "lg" ? 24 : 18}
        />
      )
    }
    case "Alert":
      return (
        <div className="ql-pc-alert" role="alert" data-tone={variant}>
          <DesignIcon name={variant === "destructive" ? "circle-help" : "bell"} />
          <div>
            <strong>{label}</strong>
            <div>{print(props.description)}</div>
          </div>
        </div>
      )
    case "Breadcrumb":
      return (
        <nav className="ql-pc-crumbs" aria-label="Breadcrumb">
          <ol>
            {positioned(crumbs, "items").map(({ item, index, key }) => (
              <li key={key} aria-current={index === crumbs.length - 1 ? "page" : undefined}>
                {index > 0 && <span aria-hidden="true">/</span>}
                {linked(input, key) ? (
                  <button
                    className="ql-pc-text-button"
                    type="button"
                    onClick={() => press(key, item)}
                  >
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
    case "Form":
      return (
        <fieldset className="ql-pc-form">
          {props.title ? <legend>{print(props.title)}</legend> : null}
          {children}
          {slots.fields}
          {slots.actions && <div className="ql-pc-row">{slots.actions}</div>}
          {!children && !slots.fields && !slots.actions && (
            <div className="ql-pc-area">Form fields</div>
          )}
        </fieldset>
      )
    case "Progress":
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
    case "Separator":
      return (
        <div className="ql-pc-separator" data-orientation={print(props.orientation)}>
          {print(props.label)}
          <hr aria-orientation={props.orientation === "vertical" ? "vertical" : "horizontal"} />
        </div>
      )
    case "Skeleton":
      return (
        <div className="ql-pc-skeleton" data-shape={print(props.shape, "text")} aria-hidden="true">
          {sequence(numberOf(props.lines, 3, 1, 20)).map((line) => (
            <span key={line} className="ql-des-bar-line" />
          ))}
        </div>
      )
    case "Spinner":
      return (
        <span role="status" className="ql-pc-row">
          <span aria-hidden="true" className="ql-pc-spinner" />
          {print(props.label) || <span className="sr-only">Loading</span>}
        </span>
      )
    default:
      return null
  }
}

export function ProjectChart({ part }: ComponentPartProps) {
  const props = part.props
  const labels = listOf(props.labels)
  const series = listOf(props.series)
  const count = labels.length || numberOf(props.points, 6, 2, 20)
  const kind = print(props.kind, "bar")
  const width = 300
  const height = 116
  const step = width / count
  const sample = Array.from({ length: count }, (_, i) => 18 + (((i + 2) * 31 + (i % 3) * 11) % 73))
  const points = sample.map((y, i) => `${i * step + step / 2},${height - y}`).join(" ")
  const slices = sample.reduce((sum, item) => sum + item, 0)
  return (
    <figure className="ql-pc-chart">
      <figcaption>
        <strong>{print(props.title)}</strong>
        {props.description ? <small>{print(props.description)}</small> : null}
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        {kind === "line" || kind === "area" ? (
          <>
            {kind === "area" && (
              <polygon
                points={`0,${height} ${points} ${width},${height}`}
                fill="currentColor"
                opacity={0.2}
              />
            )}
            <polyline points={points} fill="none" stroke="currentColor" strokeWidth={2} />
          </>
        ) : kind === "pie" ? (
          positioned(sample, "pie").map(({ item: value, index: i, key }) => {
            const share = (value / slices) * 100
            const offset = (sample.slice(0, i).reduce((sum, item) => sum + item, 0) / slices) * 100
            return (
              <circle
                key={key}
                cx={width / 2}
                cy={height / 2}
                r={32}
                pathLength={100}
                fill="none"
                stroke="currentColor"
                strokeWidth={28}
                strokeDasharray={`${Math.max(share - 1, 0)} 100`}
                strokeDashoffset={-offset}
                opacity={Math.max(0.18, 1 - i * 0.1)}
              />
            )
          })
        ) : (
          positioned(sample, "bar").map(({ item: value, index: i, key }) => (
            <rect
              key={key}
              x={i * step + step / 5}
              y={height - value}
              width={step * 0.6}
              height={value}
              rx={2}
              fill="currentColor"
              opacity={0.65}
            />
          ))
        )}
      </svg>
      {!!labels.length && (
        <div className="ql-pc-chart-labels">
          {positioned(labels, "label").map(({ item: label, key }) => (
            <span key={key}>{label}</span>
          ))}
        </div>
      )}
      {!!series.length && <small>{series.join(" · ")}</small>}
    </figure>
  )
}
