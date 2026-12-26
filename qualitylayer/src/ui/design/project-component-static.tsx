import {
  type ComponentPartProps,
  listOf,
  numberOf,
  positioned,
  print,
} from "./project-component-parts.tsx"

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
