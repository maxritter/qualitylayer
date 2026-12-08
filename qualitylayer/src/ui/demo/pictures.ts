// The pictures the demo's evidence shows, drawn and not captured (each says so in its corner, because
// the demo runs no test): the Plan and limits page of the flagship (a usage table, and an invalid
// limit refusing to save), the admin's billing mode, and a terminal where the 61st export is refused,
// which belongs to the Rate-limit task only.

const LINES: [string, string][] = [
  ["#7a8494", "$ for i in $(seq 61); do curl -s -w '%{http_code} ' $API; done"],
  ["#9ad1ff", "200 200 200 200 200 200 200 200 200 200 200 200 200 200 200"],
  ["#9ad1ff", "200 200 200 200 200 200 200 200 200 200 200 200 200 200 200"],
  ["#9ad1ff", "200 200 200 200 200 200 200 200 200 200 200 200 200 200 200"],
  ["#9ad1ff", "200 200 200 200 200 200 200 200 200 200 200 200 200 200 200"],
  ["#f7c66b", "429"],
  ["#7a8494", ""],
  ["#7a8494", "$ curl -si $API | head -n 5"],
  ["#f7c66b", "HTTP/1.1 429 Too Many Requests"],
  ["#e7e7e7", "Retry-After: 17"],
  ["#e7e7e7", "Content-Type: application/json"],
  ["#e7e7e7", ""],
  ["#e7e7e7", '{"error":"export_limit","retry_after":17}'],
]

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

const markup = (text: string) => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char)

// An SVG image follows its embedding element's color-scheme, including a manual App theme.
// Keep the illustrative evidence readable when the visitor switches themes after opening it.
const picturePalette: Record<string, string> = {
  "#111317": "bg",
  "#f6f7f9": "bg",
  "#fff": "bg",
  "#1b1e24": "panel",
  "#e7e9ee": "panel",
  "#1c2230": "ink",
  "#e7e7e7": "ink",
  "#7a8494": "muted",
  "#5b6270": "muted",
  "#9aa1ad": "muted",
  "#6b7280": "muted",
  "#9ad1ff": "blue",
  "#3b6fe0": "blue",
  "#eef3ff": "blue-soft",
  "#f7c66b": "amber",
  "#d98a1c": "amber",
  "#a35f00": "amber",
  "#dde1e8": "line",
  "#c4cad4": "line",
  "#c4372f": "danger",
}
const PICTURE_STYLE =
  "<style>:root{--picture-bg:#ffffff;--picture-panel:#fafafa;--picture-ink:#171717;--picture-muted:#4d4d4d;--picture-blue:#2076c5;--picture-blue-soft:#eef3ff;--picture-amber:#9d6607;--picture-line:#e6e6e6;--picture-danger:#c4372f;--picture-on-blue:#ffffff}@media(prefers-color-scheme:dark){:root{--picture-bg:#0a0a0a;--picture-panel:#1a1a1a;--picture-ink:#ededed;--picture-muted:#a1a1a1;--picture-blue:#5da3e5;--picture-blue-soft:#132235;--picture-amber:#f7b23b;--picture-line:#2e2e2e;--picture-danger:#ff6369;--picture-on-blue:#081522}}</style>"

const themedPicture = (svg: string): string => {
  const themed = svg.replace(/#[\da-f]{3,6}\b/g, (color) =>
    picturePalette[color] ? `var(--picture-${picturePalette[color]})` : color,
  )
  const openTagEnd = themed.indexOf(">")
  if (openTagEnd === -1) return themed
  return `${themed.slice(0, openTagEnd + 1)}${PICTURE_STYLE}${themed.slice(openTagEnd + 1)}`
}

/** The picture as an SVG document: a terminal window, 720 by 370. */
export function refusedExportSvg(): string {
  const rows = LINES.map(
    ([color, text], i) =>
      `<text x="24" y="${72 + i * 21}" fill="${color}" xml:space="preserve">${markup(text)}</text>`,
  ).join("")
  return themedPicture(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 370" width="720" height="370" role="img" aria-label="A terminal: the 61st export is refused with HTTP 429 and Retry-After 17">',
      '<rect width="720" height="370" rx="10" fill="#111317"/>',
      '<rect width="720" height="38" rx="10" fill="#1b1e24"/><rect y="28" width="720" height="10" fill="#1b1e24"/>',
      '<circle cx="22" cy="19" r="6" fill="#ff5f57"/><circle cx="42" cy="19" r="6" fill="#febc2e"/><circle cx="62" cy="19" r="6" fill="#28c840"/>',
      '<text x="360" y="24" fill="#9aa1ad" font-family="ui-sans-serif,system-ui,sans-serif" font-size="12" text-anchor="middle">export limit: one account, one minute</text>',
      `<g font-family="ui-monospace,Menlo,Consolas,monospace" font-size="12">${rows}</g>`,
      '<text x="696" y="356" fill="#6b7280" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" text-anchor="end">Illustrative: drawn for this demo, not captured from a run</text>',
      "</svg>",
    ].join(""),
  )
}

/** A themed browser window with its frame; `body` is drawn inside it at (0, 40). */
const frame = (label: string, title: string, body: string) =>
  themedPicture(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 370" width="720" height="370" role="img" aria-label="${markup(label)}">`,
      '<rect width="720" height="370" rx="10" fill="#f6f7f9"/>',
      '<rect width="720" height="34" rx="10" fill="#e7e9ee"/><rect y="24" width="720" height="10" fill="#e7e9ee"/>',
      '<circle cx="20" cy="17" r="5" fill="#ff5f57"/><circle cx="38" cy="17" r="5" fill="#febc2e"/><circle cx="56" cy="17" r="5" fill="#28c840"/>',
      `<text x="360" y="21" fill="#5b6270" font-family="ui-sans-serif,system-ui,sans-serif" font-size="11" text-anchor="middle">${markup(title)}</text>`,
      `<g font-family="ui-sans-serif,system-ui,sans-serif" font-size="12">${body}</g>`,
      '<text x="704" y="360" fill="#7a8494" font-family="ui-sans-serif,system-ui,sans-serif" font-size="10" text-anchor="end">Illustrative: drawn for this demo, not captured from a run</text>',
      "</svg>",
    ].join(""),
  )

const METERS: [string, string, number, string][] = [
  ["API calls", "612,408 of 1,000,000", 0.61, "#3b6fe0"],
  ["Seats", "14 of 15", 0.93, "#d98a1c"],
  ["Storage", "41 of 250 GB", 0.16, "#3b6fe0"],
]

/**
 * The flagship's Plan and limits page: this month's use against the plan for each meter, and a limit
 * field that refuses an invalid value with its error. 720 by 370.
 */
function planLimitsSvg(): string {
  const rows = METERS.map(([name, use, share, color], i) => {
    const y = 96 + i * 44
    return [
      `<text x="32" y="${y}" fill="#1c2230" font-weight="600">${markup(name)}</text>`,
      `<text x="32" y="${y + 16}" fill="#5b6270" font-size="11">${markup(use)}</text>`,
      `<rect x="250" y="${y - 8}" width="220" height="8" rx="4" fill="#dde1e8"/>`,
      `<rect x="250" y="${y - 8}" width="${Math.round(220 * share)}" height="8" rx="4" fill="${color}"/>`,
      share >= 0.8 ? `<text x="486" y="${y}" fill="#a35f00" font-size="11">80% reached</text>` : "",
    ].join("")
  }).join("")
  const body = [
    '<text x="32" y="64" fill="#1c2230" font-size="17" font-weight="700">Plan and limits</text>',
    '<text x="688" y="64" fill="#5b6270" text-anchor="end">Growth plan, this month</text>',
    rows,
    '<line x1="32" y1="236" x2="688" y2="236" stroke="#dde1e8"/>',
    '<text x="32" y="262" fill="#1c2230" font-weight="600">Limit for API calls</text>',
    '<rect x="32" y="272" width="190" height="30" rx="6" fill="#fff" stroke="#c4372f" stroke-width="1.5"/>',
    '<text x="44" y="291" fill="#1c2230">-5</text>',
    '<text x="236" y="291" fill="#c4372f">Enter a whole number, at least 1.</text>',
    '<rect x="520" y="272" width="80" height="30" rx="6" fill="#dde1e8"/><text x="560" y="291" fill="#7a8494" text-anchor="middle">Save</text>',
    '<rect x="608" y="272" width="80" height="30" rx="6" fill="none" stroke="#c4cad4"/><text x="648" y="291" fill="#1c2230" text-anchor="middle">Cancel</text>',
  ].join("")
  return frame(
    "The Plan and limits page: use per meter this month, and a limit of minus 5 refused with an error",
    "Plan and limits - app.acme.test/usage",
    body,
  )
}

/** The admin's billing mode for one account: usage selected, with its reason and the date it applies from. */
function billingModeSvg(): string {
  const body = [
    '<text x="32" y="64" fill="#1c2230" font-size="17" font-weight="700">Account 42: Billing mode</text>',
    '<rect x="32" y="84" width="300" height="64" rx="8" fill="#fff" stroke="#c4cad4"/>',
    '<text x="48" y="108" fill="#1c2230" font-weight="600">Seats</text><text x="48" y="128" fill="#5b6270" font-size="11">14 seats, billed monthly</text>',
    '<rect x="352" y="84" width="300" height="64" rx="8" fill="#eef3ff" stroke="#3b6fe0" stroke-width="1.5"/>',
    '<text x="368" y="108" fill="#1c2230" font-weight="600">Usage</text><text x="368" y="128" fill="#5b6270" font-size="11">Billed by tier, with proration</text>',
    '<text x="32" y="184" fill="#1c2230" font-weight="600">Reason</text>',
    '<rect x="32" y="194" width="620" height="30" rx="6" fill="#fff" stroke="#c4cad4"/>',
    '<text x="44" y="213" fill="#1c2230">Customer asked for pay-as-you-go from November</text>',
    '<text x="32" y="254" fill="#5b6270">Applies from 1 November. The current cycle stays on seats.</text>',
    '<rect x="32" y="272" width="80" height="30" rx="6" fill="#3b6fe0"/><text x="72" y="291" fill="var(--picture-on-blue)" text-anchor="middle">Switch</text>',
  ].join("")
  return frame(
    "The admin: account 42 switched from seats to usage billing, applying from 1 November",
    "Admin / Accounts / 42",
    body,
  )
}

/** The picture a piece of the flagship's evidence is: the page it names. */
export function flagshipEvidenceSvg(name: string): string {
  return name === "it2-billing-mode.png" ? billingModeSvg() : planLimitsSvg()
}

const ILLUSTRATIVE_OUTPUT = "# Illustrative: written for this demo, not captured from a run"

/** The record of each acceptance step the demo's review shows as terminal output, by its file name. */
export const ACCEPTANCE_OUTPUT = {
  retry: "output-a1c0ffee0123456789abcdef.txt",
  latency: "output-a2c0ffee0123456789abcdef.txt",
  seats: "output-a3c0ffee0123456789abcdef.txt",
  proration: "output-a4c0ffee0123456789abcdef.txt",
  replay: "output-a5c0ffee0123456789abcdef.txt",
  overhead: "output-a6c0ffee0123456789abcdef.txt",
  trace: "output-a7c0ffee0123456789abcdef.txt",
  outage: "output-a8c0ffee0123456789abcdef.txt",
  limit: "output-a9c0ffee0123456789abcdef.txt",
  alert: "output-aac0ffee0123456789abcdef.txt",
  audit: "output-abc0ffee0123456789abcdef.txt",
} as const

const OUTPUTS: Record<string, string[]> = {
  [ACCEPTANCE_OUTPUT.retry]: [
    "$ npm run replay -- --request req_8f2a --times 10",
    "gateway   10 × POST /v1/complete · x-request-id: req_8f2a · 200",
    "meter     10 events · 1 distinct request id",
    "ledger    1 entry · account 42 · window 09:40–09:45",
    "invoice   1 usage line · 1 request · $0.0080",
    "PASS  a retried request counts once",
  ],
  [ACCEPTANCE_OUTPUT.latency]: [
    "$ npm run e2e -- usage-latency",
    "09:41:07  request sent            req_c41d",
    "09:41:07  meter event published   meter-events/7 @ 918204",
    "09:45:00  window closed           09:40–09:45",
    "09:45:02  ledger entry written",
    "09:45:03  Plan and limits shows   612,409 API calls",
    "PASS  visible after 3 min 56 s (limit 5 min)",
  ],
  [ACCEPTANCE_OUTPUT.seats]: [
    "$ npm run invoices:diff -- --mode seats --against 2026-09",
    "398 seat accounts · 398 invoices rendered",
    "398 identical to September, byte for byte",
    "0 differ",
    "PASS  seat invoices stay unchanged",
  ],
  [ACCEPTANCE_OUTPUT.proration]: [
    "$ npm run e2e -- proration --clock 2026-10-12",
    "plan      Scale → Team on day 12 of 30",
    "days 1–11   Scale tiers · 412,300 calls · $2,884.10",
    "days 12–30  Team tiers  · 198,640 calls · $1,589.12",
    "invoice   2 usage lines · $4,473.22 · expected $4,473.22",
    "PASS  both tiers prorated to the cent",
  ],
  [ACCEPTANCE_OUTPUT.replay]: [
    "$ npm run backfill -- --days 90 --dark",
    "access logs   90 days · 61,204,118 billable requests",
    "dark invoices 1,204 written beside the real ones",
    "largest gap   0.04 % (account 318)",
    "PASS  every dark invoice within 0.1 %",
  ],
  [ACCEPTANCE_OUTPUT.overhead]: [
    "$ npm run bench -- gateway --rps 2000 --minutes 10",
    "requests  1,200,000 · 0 dropped",
    "metering  p50 0.3 ms · p95 0.9 ms · p99 1.4 ms",
    "PASS  under 2 ms at p99",
  ],
  [ACCEPTANCE_OUTPUT.trace]: [
    "$ npm run invoices:trace -- --invoice inv_test_2210 --line 2",
    "line 2    API calls · 18,420 · $147.36",
    "windows   288 · 2026-10-03 00:00 to 24:00",
    "sum       18,420",
    "PASS  the windows add up to the line",
  ],
  [ACCEPTANCE_OUTPUT.outage]: [
    "$ npm run chaos -- retry-storm --retries 1000 --stop kafka --minutes 10",
    "gateway   1,000 × 200 · 0 errors",
    "spool     1,000 events held on disk · flushed after 10 min 02 s",
    "ledger    1 entry before · 1 entry after",
    "PASS  the count is unchanged",
  ],
  [ACCEPTANCE_OUTPUT.limit]: [
    "$ npm run e2e -- limits-save",
    "page      limit saved · 100 requests · 37 used",
    "GET /v1/usage/limits   { limit: 100, used: 37 }",
    "PASS  the page and the usage API agree",
  ],
  [ACCEPTANCE_OUTPUT.alert]: [
    "$ npm run e2e -- limit-alert",
    "limit     100 requests",
    "sent 81   alert shown on the page · 1 email queued",
    "sent 86   no second email",
    "PASS  one alert, one email",
  ],
  [ACCEPTANCE_OUTPUT.audit]: [
    "$ npm run audit -- --account acct_test_42 --last 1",
    "2026-10-14 10:02  billing mode  seats → usage",
    "by        finance@acme.example · effective next cycle",
    "PASS  one entry with the old mode, the new mode, who and when",
  ],
}

/** What a flagship check kept as text: a line saying the output is illustrative, the demo runs no test. */
export const flagshipEvidenceText = (name: string): string =>
  OUTPUTS[name] !== undefined
    ? [...(OUTPUTS[name] as string[]), "", ILLUSTRATIVE_OUTPUT].join("\n")
    : `${name}\n\nIllustrative: the demo runs no scenario. A real run keeps its output here.`
