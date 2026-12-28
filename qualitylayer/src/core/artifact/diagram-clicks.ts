// A drawn diagram answers a click: on a part, what it is, the author's line about it, its file and what it
// is connected to; on a message of a sequence, that step, and from there the ones before and after. The
// rest of the drawing steps back meanwhile. Agents write nothing for it but the optional lines
// (docs/page-diagram-parts.ts). It runs inside the page, so it also works in a file that left the App.

import {
  dotOn,
  dotsOn,
  headOf,
  nameOf,
  noteOf,
  piece,
  placeCard,
  rowsOf,
  titled,
  wayOf,
} from "./diagram-clicks-card.ts"
import {
  drawnLinks,
  farFrom,
  linksIn,
  messagesIn,
  partAt,
  wordsIn,
} from "./diagram-clicks-links.ts"
import { OPENING, openParts } from "./diagram-clicks-open.ts"

const D = "[data-ql-diagram]"

export const DIAGRAM_CLICKS_CSS = [
  `${D} :is([data-ql-part],[data-ql-step],.messageText){cursor:pointer}`,
  `${D} [data-ql-part]{transition:opacity .16s,filter .16s;outline:none}`,
  `${D} :is(.node,[data-et=participant])[data-ql-part]:hover{filter:drop-shadow(0 2px 6px color-mix(in srgb,var(--ql-d-text) 24%,transparent))}`,
  `${D} [data-ql-part]:focus-visible{outline:2px solid var(--ql-d-accent);outline-offset:3px;border-radius:9px}`,
  `${D}>svg[data-ql-open] :is(.node,[data-edge],.edgeLabel .label,[data-et=participant],[data-et=message],[data-et=note],.messageText,.sectionTitle,.loopLine,.labelBox,.labelText,.loopText):not([data-ql-lit]){opacity:.2}`,
  ".ql-dc-card{position:absolute;z-index:2147483000;box-sizing:border-box;width:max-content;min-width:200px;max-width:300px;padding:12px 14px;border:1px solid color-mix(in srgb,var(--ql-d-text) 16%,var(--ql-d-ground));border-radius:12px;background:var(--ql-d-ground);color:var(--ql-d-text);box-shadow:0 10px 30px -8px rgb(0 0 0/.28);font:400 13.5px/1.45 var(--page-font,Geist,system-ui,sans-serif);text-align:left}",
  ".ql-dc-title{display:flex;align-items:center;gap:8px}.ql-dc-name{font-weight:600;font-size:14px}",
  ".ql-dc-mark{padding:1px 7px;border-radius:99px;font-size:11.5px;font-weight:500;background:color-mix(in srgb,var(--ql-d-accent) 13%,transparent);color:var(--ql-d-accent)}.ql-dc-removed{background:color-mix(in srgb,var(--ql-d-text) 9%,transparent);color:var(--ql-d-muted)}",
  ".ql-dc-file,.ql-dc-more{color:var(--ql-d-muted);font-size:12.5px}.ql-dc-file{font-family:Geist Mono,ui-monospace,Menlo,monospace;font-size:12px;width:max-content;max-width:100%;overflow-wrap:anywhere}",
  ".ql-dc-note{margin:7px 0 0;font-size:13.5px;line-height:1.45;color:inherit}",
  ".ql-dc-ways{display:grid;gap:1px;margin:9px -6px -4px;padding-top:7px;border-top:1px solid color-mix(in srgb,var(--ql-d-text) 10%,var(--ql-d-ground))}",
  ".ql-dc-way{display:flex;gap:7px;align-items:baseline;margin:0;padding:3px 6px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;text-align:left}button.ql-dc-way{cursor:pointer}button.ql-dc-way:hover{background:color-mix(in srgb,var(--ql-d-text) 6%,transparent)}",
  ".ql-dc-arrow{color:var(--ql-d-accent)}.ql-dc-to{font-weight:500;white-space:nowrap}.ql-dc-words{color:var(--ql-d-muted);font-size:12.5px}",
  ".ql-dc-walk{display:flex;align-items:center;gap:4px;margin:9px 0 -4px -6px}.ql-dc-count{min-width:52px;text-align:center;color:var(--ql-d-muted);font-size:12.5px}",
  ".ql-dc-go{width:26px;height:26px;padding:0;border:0;border-radius:6px;background:none;color:inherit;font:inherit;cursor:pointer}.ql-dc-go:hover:not(:disabled){background:color-mix(in srgb,var(--ql-d-text) 7%,transparent)}.ql-dc-go:disabled{opacity:.3;cursor:default}",
  `${D} .ql-dc-dot{fill:var(--ql-d-accent)!important;stroke:none!important}`,
  "@media print{.ql-dc-card,.ql-dc-dot{display:none}}@media (prefers-reduced-motion:reduce){[data-ql-diagram] [data-ql-part]{transition:none}}",
].join("")

const FUNCTIONS = [
  wordsIn,
  farFrom,
  partAt,
  drawnLinks,
  messagesIn,
  linksIn,
  piece,
  rowsOf,
  nameOf,
  titled,
  headOf,
  noteOf,
  wayOf,
  placeCard,
  dotOn,
  dotsOn,
  ...OPENING,
]

/**
 * The page gets them as source text. A bundler may shorten a name or write a declaration as
 * `x = function () {}`: the others call it by the name it has then, so it is assigned to that. The one that
 * starts is called by nobody, so it needs no name.
 */
const SOURCE = FUNCTIONS.map((each) => `var ${each.name}=${each};`).join("\n")

export const DIAGRAM_CLICKS = `<script>(() => {${SOURCE}\n(${openParts})()})()</script>`
