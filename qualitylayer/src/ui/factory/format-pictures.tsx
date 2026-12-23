// A small picture of each page format, for the Studio's Add section menu: what the section will look
// like, in a few neutral shapes. The word and the tag beside it are what the outline gets.

import type { ReactNode } from "react"
import type { PageFormat } from "../../core/factory/page-formats.ts"

/** The tag a new section starts with; the names are there to be changed. */
export const FORMAT_TAG: Partial<Record<PageFormat, string>> = {
  columns: "columns: In, Out",
  table: "table: Name, What it holds",
}

const line = (x: number, y: number, width: number, height = 2) => (
  <rect key={`${x}:${y}`} x={x} y={y} width={width} height={height} rx={1} />
)
const box = (x: number, y: number, width: number, height: number) => (
  <rect
    key={`b${x}:${y}`}
    x={x + 0.5}
    y={y + 0.5}
    width={width - 1}
    height={height - 1}
    rx={2}
    className="o"
  />
)
const dot = (x: number, y: number, r = 1.5) => <circle key={`d${x}:${y}`} cx={x} cy={y} r={r} />
const rows = [7, 14, 21] as const
const frame = box(4, 3, 40, 22)

const PICTURE: Record<PageFormat, ReactNode> = {
  text: [line(4, 6, 40), line(4, 11, 36), line(4, 16, 40), line(4, 21, 22)],
  note: [frame, dot(10, 10, 2.5), line(16, 9, 22), line(16, 14, 24), line(16, 19, 14)],
  warning: [
    frame,
    <path key="t" d="M10 7.5 13 13H7Z" />,
    line(16, 9, 22),
    line(16, 14, 24),
    line(16, 19, 14),
  ],
  tabs: [
    line(4, 4, 12, 4),
    <g key="q" className="q">
      {line(18, 4, 12, 4)}
      {line(32, 4, 12, 4)}
    </g>,
    box(4, 11, 40, 14),
    line(8, 16, 26),
  ],
  bullets: rows.map((y) => [dot(7, y), line(12, y - 1, y === 14 ? 24 : 30)]),
  steps: rows.map((y) => [box(4, y - 3, 6, 6), line(14, y - 1, y === 14 ? 24 : 30)]),
  checklist: rows.map((y) => [box(4, y - 3, 6, 6), line(14, y - 1, y === 21 ? 18 : 26)]),
  columns: [
    frame,
    <path key="v" d="M24 3.5v21" className="o" />,
    line(8, 8, 10),
    line(8, 14, 12),
    line(8, 19, 8),
    line(28, 8, 10),
    line(28, 14, 12),
  ],
  cards: [
    box(4, 3, 19, 10),
    box(25, 3, 19, 10),
    box(4, 15, 19, 10),
    box(25, 15, 19, 10),
    ...[7, 28].flatMap((x) => [line(x, 7, 9), line(x, 19, 9)]),
  ],
  options: [
    <rect key="c" x={4.5} y={3.5} width={18} height={21} rx={2} className="o s" />,
    box(25, 3, 19, 22),
    dot(18, 8, 2),
    line(8, 7, 7),
    line(8, 14, 11),
    line(8, 19, 8),
    line(29, 7, 7),
    line(29, 14, 11),
  ],
  timeline: [
    <path key="l" d="M7 10h34" className="o" />,
    ...[7, 22, 37].flatMap((x) => [dot(x, 10, 2.5), line(x - 3, 17, 10), line(x - 3, 21, 7)]),
  ],
  numbers: [4, 19, 34].flatMap((x) => [line(x, 7, 10, 7), line(x, 19, 8)]),
  facts: [
    frame,
    <path key="v" d="M18 3.5v21M4.5 10.5h39M4.5 17.5h39" className="o" />,
    ...[6, 13, 20].flatMap((y) => [line(8, y, 6), line(22, y, y === 13 ? 10 : 16)]),
  ],
  table: [
    frame,
    <path key="v" d="M17.5 3.5v21M30.5 3.5v21M4.5 10.5h39M4.5 17.5h39" className="o" />,
    line(8, 6, 6),
    line(21, 6, 6),
    line(34, 6, 6),
  ],
  diagram: [
    box(4, 9, 11, 10),
    box(19, 3, 11, 9),
    box(33, 9, 11, 10),
    <path key="p" d="M15 14h4M30 7.5h3" className="o" />,
    box(19, 16, 11, 9),
  ],
  artifact: [
    frame,
    <path key="h" d="M4.5 8.5h39" className="o" />,
    dot(8, 6, 1),
    line(16, 13, 16),
    line(18, 18, 12, 3),
  ],
  pictures: [4, 25].flatMap((x) => [
    box(x, 5, 19, 13),
    <path key={x} d={`M${x + 3} 16l5-6 4 4 2-2 3 4z`} />,
    line(x, 21, 11),
  ]),
  compare: [
    frame,
    <path key="v" d="M24 1v26" className="o s" />,
    line(8, 9, 11, 9),
    dot(24, 14, 2.5),
  ],
  snippet: [frame, line(8, 8, 9), line(19, 8, 14), line(12, 13, 18), line(8, 18, 6)],
  diff: [frame, line(8, 8, 20), line(8, 13, 3), line(13, 13, 22), line(8, 18, 3), line(13, 18, 16)],
  files: rows.map((y) => [
    <path key={y} d={`M5 ${y - 3}h3l2 2v4H5z`} className="o" />,
    line(14, y - 1, y === 14 ? 26 : 20),
  ]),
}

const BLOCK_PICTURE = [
  box(4, 3, 19, 10),
  box(25, 3, 19, 10),
  box(4, 15, 19, 10),
  <path key="p" d="M34.5 16v8M30.5 20h8" className="o" />,
]

export function FormatPicture({ format }: { format: PageFormat | "block" }) {
  return (
    <svg
      className="fac-fmt size-auto"
      viewBox="0 0 48 28"
      width={48}
      height={28}
      aria-hidden="true"
    >
      {format === "block" ? BLOCK_PICTURE : PICTURE[format]}
    </svg>
  )
}
