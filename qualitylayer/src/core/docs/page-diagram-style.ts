// How a Mermaid diagram looks on a drawn page: part of the page, not a picture pasted into it. It stands on
// the page's own ground without a frame, in the page's type and colours, and follows them in every theme.
// Mermaid computes with colours, so it draws with a palette of plain ones; each is then replaced by the
// page's variable for that role. One drawing therefore serves light and dark.

import { type DiagramPalette, mermaidConfigOf, normalizeMermaidSyntax } from "./mermaid-style.ts"
import { markParts } from "./page-diagram-parts.ts"

/** One colour for each role, no two alike, so each can be found again in the drawing. */
const DRAWN: DiagramPalette = {
  paper: "#fefefe",
  surface: "#fdfdfd",
  surface2: "#f1f1f1",
  text: "#171717",
  muted: "#4e4e4e",
  node: "#b1b1b1",
  group: "#e1e1e1",
  line: "#7a7a7a",
  accent: "#2076c5",
  accentInk: "#1a649f",
  accentSoft: "#e9f1f9",
  amber: "#9d6607",
}

const mix = (share: number) => `color-mix(in srgb,var(--ql-d-text) ${share}%,var(--ql-d-ground))`

const ON_PAGE: Record<keyof DiagramPalette, string> = {
  paper: "var(--ql-d-ground)",
  surface: "var(--ql-d-ground)",
  surface2: mix(5),
  text: "var(--ql-d-text)",
  muted: "var(--ql-d-muted)",
  node: mix(26),
  group: mix(14),
  line: mix(48),
  accent: "var(--ql-d-accent)",
  accentInk: "var(--ql-d-text)",
  accentSoft: "color-mix(in srgb,var(--ql-d-accent) 11%,var(--ql-d-ground))",
  amber: "var(--ql-d-accent)",
}

/** The page's variables (page.html.tmpl); a page without them gets the App's own colours. */
export const PAGE_DIAGRAM_COLOURS = {
  light: { ground: "#ffffff", text: "#171717", muted: "#5c5c5c", accent: "#2076c5" },
  dark: { ground: "#191c21", text: "#cbd0d7", muted: "#8f949a", accent: "#81b4e5" },
} as const

/**
 * More colours for a page, each the theme's own accent with its hue turned, so they suit every theme and
 * turn grey with a grey one. The first is kept data, the third a question; groups and those who take part
 * in a sequence take turns.
 */
const TURNS = [-75, 45, 180, 115, 0]
export const PAGE_DIAGRAM_TONES = {
  plain: TURNS.map((_turn, at) => `--ql-d-${at + 1}:var(--ql-d-accent)`).join(";"),
  turned: TURNS.map(
    (turn, at) => `--ql-d-${at + 1}:oklch(from var(--ql-d-accent) l min(c,.14) calc(h + ${turn}))`,
  ).join(";"),
}

const toned = (share: number, over = "ground") =>
  over === "ground"
    ? `color-mix(in srgb,var(--ql-tone) calc(${share}% * var(--ql-d-more)),var(--ql-d-ground))`
    : `color-mix(in srgb,var(--ql-tone) ${share}%,var(--ql-d-${over}))`

const TONED = [
  ...TURNS.map((_turn, at) => `[data-ql-tone="${at + 1}"] { --ql-tone: var(--ql-d-${at + 1}); }`),
  '[data-ql-kind="store"] { --ql-tone: var(--ql-d-1); } [data-ql-kind="ask"] { --ql-tone: var(--ql-d-3); }',
  `.cluster[data-ql-tone] > rect { fill: ${toned(7)} !important; }`,
  `.cluster[data-ql-tone] text { fill: ${toned(65, "text")} !important; }`,
  `rect.actor { fill: ${toned(14)} !important; }`,
  `.actor-man circle, .actor-man line { stroke: ${toned(75, "text")} !important; }`,
  `line.actor-line { stroke: ${toned(38)} !important; }`,
  `[data-et="message"] { stroke: ${toned(80, "text")} !important; }`,
  'marker[id$="arrowhead"] path { fill: context-stroke !important; stroke: context-stroke !important; }',
  // The words of a message keep the lifelines they cross at a distance.
  ".messageText, .loopText, .loopText tspan { paint-order: stroke; stroke: var(--ql-d-ground) !important; stroke-width: 6px; stroke-linejoin: round; }",
  `[data-ql-kind="ask"] > polygon, [data-ql-kind="store"] > path, [data-ql-kind="store"]:not([id*="-entity-"]) > .outer-path > path { fill: ${toned(10)} !important; stroke: ${toned(50)} !important; }`,
  `[data-ql-kind="store"] > .outer-path > path:first-child { fill: ${toned(16)} !important; }`,
]

const BOX = "rect.basic, .outer-path > path"

function pageCss(p: DiagramPalette): string {
  const boxes = (mark: string) =>
    [`${mark} > rect`, `${mark} > polygon`, `${mark} > path`, `${mark} > circle`]
      .concat(BOX.split(", ").map((box) => `${mark} ${box}`))
      .join(", ")
  return [
    ".node, .cluster, .actor, .classGroup, .er { filter: none !important; }",
    `.node rect, .node polygon, .node path, .node circle { stroke: ${p.node} !important; stroke-width: 1px !important; }`,
    ".node .label rect, .node rect.background { stroke: none !important; }",
    ".node rect { rx: 9px; ry: 9px; }",
    // A group is a quiet field behind its parts; its name stands small in the corner.
    `.cluster rect { fill: ${p.surface2} !important; stroke: none !important; rx: 14px; ry: 14px; }`,
    `.cluster-label text, .cluster text { fill: ${p.muted} !important; font-weight: 600 !important; }`,
    // A box says its name, and in a quieter line what it is or where it lives.
    '.node .label:not([class*="attribute-"]) .row:first-child .text-inner-tspan { font-weight: 600 !important; }',
    `.node .label:not([class*="attribute-"]) .row:not(:first-child) .text-inner-tspan { fill: ${p.muted} !important; }`,
    `.node .members-group .label .row:first-child .text-inner-tspan, .node .methods-group .label .row:first-child .text-inner-tspan { font-weight: normal !important; fill: ${p.text} !important; }`,
    "text, tspan { stroke: none; }",
    `.edgeLabel text, .edgeLabel tspan { fill: ${p.muted} !important; }`,
    `.edgeLabel rect, .edgeLabel .label rect, .labelBkg { fill: ${p.paper} !important; opacity: 1 !important; rx: 5px; ry: 5px; }`,
    `.flowchart-link, .edgePath path, path.transition, .relation, .relationshipLine { stroke: ${p.line} !important; stroke-width: 1.25px !important; }`,
    `marker path, .arrowheadPath, .arrowMarkerPath { fill: ${p.line} !important; stroke: ${p.line} !important; }`,
    `marker[id*="_er-"] path, marker[id*="_er-"] line { fill: none !important; stroke: ${p.line} !important; }`,
    `marker[id*="extension"] path, marker[id*="realization"] path, marker[id*="aggregation"] path, marker[id*="dependency"] path, marker[id*="lollipop"] path { fill: ${p.surface} !important; stroke: ${p.line} !important; }`,
    // A sequence: who takes part as quiet name plates, thin lifelines, blocks as fields without a frame.
    `rect.actor { fill: ${p.surface2} !important; stroke: none !important; rx: 9px; ry: 9px; }`,
    `text.actor > tspan, .actor-man text, .actor-man tspan { fill: ${p.text} !important; font-weight: 600; }`,
    `.actor-man circle, .actor-man line { stroke: ${p.text} !important; fill: none !important; stroke-width: 1.5px !important; }`,
    `line.actor-line { stroke: ${p.group} !important; }`,
    `.messageLine0, .messageLine1 { stroke: ${p.line} !important; stroke-width: 1.25px !important; }`,
    `.loopLine { stroke: ${p.group} !important; stroke-dasharray: none !important; } .labelBox { fill: ${p.surface2} !important; stroke: none !important; }`,
    `.labelText, .labelText tspan, .loopText, .loopText tspan { fill: ${p.muted} !important; font-weight: 600 !important; }`,
    `rect.note { fill: ${p.accentSoft} !important; stroke: none !important; rx: 6px; ry: 6px; }`,
    `.noteText, .noteText tspan { fill: ${p.text} !important; }`,
    `.node circle.state-start { fill: ${p.text} !important; stroke: ${p.text} !important; }`,
    `.er .entityBox, .er .attributeBoxOdd, .er .attributeBoxEven, .classGroup rect, .classGroup line, .divider { stroke: ${p.node} !important; stroke-width: 1px !important; }`,
    // A table: its name on a tinted head, its fields on the ground.
    `.node > .outer-path > path:first-child { fill: ${p.surface2} !important; }`,
    `[class^="row-rect"] > path:first-child { fill: ${p.paper} !important; }`,
    `[class^="row-rect"] > path:last-child, .divider path { stroke: ${p.group} !important; }`,
    ".statediagram-state text, .statediagram-state tspan { text-anchor: middle !important; }",
    `[id*="ZERO"] circle, marker circle { fill: ${p.paper} !important; stroke: ${p.line} !important; }`,
    ...TONED,
    // The marks. New and focal parts are tinted; a changed one has the accent's outline, a removed one fades.
    `${boxes(".focal")}, ${boxes(".new")} { fill: ${p.accentSoft} !important; stroke: ${p.accent} !important; stroke-width: 1.5px !important; }`,
    `${boxes(".changed")} { stroke: ${p.accent} !important; stroke-width: 1.5px !important; }`,
    // The quieter line of a tinted box is a little less quiet, so it reads in every theme.
    '.node:is(.focal, .new, [data-ql-kind="store"], [data-ql-kind="ask"]) .label:not([class*="attribute-"]) .row:not(:first-child) .text-inner-tspan { fill: color-mix(in srgb,var(--ql-d-muted) 45%,var(--ql-d-text)) !important; }',
    `${boxes(".removed")} { stroke-dasharray: 4 4 !important; }`,
    `.removed text, .removed .nodeLabel { text-decoration: line-through; opacity: .7; }`,
  ].join("\n")
}

export const pageDiagramConfig = () => mermaidConfigOf(DRAWN, { dark: false, css: pageCss(DRAWN) })

/** A question is as tall as it is wide in a diamond; six corners say the same in a third of the height. */
const flatDecisions = (source: string): string =>
  /^\s*(?:flowchart|graph)\b/.test(source)
    ? source.replace(
        /(?<=[\w-])\{(?:"([^"\n]*)"|([^{}"\n|]+))\}(?!\})/g,
        (_whole, quoted?: string, bare?: string) => `{{"${quoted ?? bare}"}}`,
      )
    : source

export const pageDiagramSource = (source: string): string =>
  flatDecisions(normalizeMermaidSyntax(source))

/** Mermaid writes a colour of its theme's CSS as `rgb(0, 0, 0)`. */
const rgbOf = (hex: string): string =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`

/** Mermaid starts a state's short name at the left of its box. */
const centreStates = (svg: string): string =>
  svg.replace(
    /(<g class="node\s+statediagram-state[^>]*>\s*<rect[^>]*>(?:<\/rect>)?\s*<g class="label"[^>]*transform="translate\()-?[\d.]+/g,
    (_whole, before: string) => `${before}0`,
  )

/** The drawing as a part of the page: in its colours, names in the middle of their boxes, its parts named. */
export function asPartOfPage(drawn: string, source: string): string {
  // A comment on a part says where it is: in the diagram.
  const svg = markParts(centreStates(drawn), source).replace("<svg", '<svg data-ql-name="Diagram"')
  const roles = Object.keys(ON_PAGE) as (keyof DiagramPalette)[]
  const follow = (text: string) =>
    roles.reduce(
      (now, role) =>
        now.replaceAll(DRAWN[role], ON_PAGE[role]).replaceAll(rgbOf(DRAWN[role]), ON_PAGE[role]),
      text,
    )
  return svg
    .replace(/<style>[\s\S]*?<\/style>/g, follow)
    .replace(/ (?:fill|stroke)="#[0-9a-f]{6}"/gi, follow)
}
