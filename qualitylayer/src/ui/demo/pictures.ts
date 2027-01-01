// What the demo's checks kept: the output of each recorded step (written for the demo and saying so, because
// the demo runs no test), and for the Rate-limit task a drawn terminal where the 61st export is refused. The
// screens of the drawn result pages are pictures of their own (`stop-pages.ts`).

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

const ILLUSTRATIVE_OUTPUT = "# Illustrative: written for this demo, not captured from a run"

/** The record of each step the review shows as terminal output, by its file name. */
export const ACCEPTANCE_OUTPUT = {
  replay: "output-a1c0ffee0123456789abcdef.txt",
  crash: "output-a2c0ffee0123456789abcdef.txt",
  message: "output-a3c0ffee0123456789abcdef.txt",
  tabs: "output-a4c0ffee0123456789abcdef.txt",
  bankDownLimited: "output-a5c0ffee0123456789abcdef.txt",
  bankDown: "output-a6c0ffee0123456789abcdef.txt",
  checkout: "output-a7c0ffee0123456789abcdef.txt",
  dates: "output-b1c0ffee0123456789abcdef.txt",
  export: "output-c1c0ffee0123456789abcdef.txt",
  exportSmall: "output-c2c0ffee0123456789abcdef.txt",
  exportFile: "output-c3c0ffee0123456789abcdef.txt",
} as const

const OUTPUTS: Record<string, string[]> = {
  [ACCEPTANCE_OUTPUT.replay]: [
    "$ npm run replay -- --month 2026-11",
    "payments       1,204,118 · same timeouts at the same moments",
    "no answer      9,406 · each asked about by its key",
    "charged twice  0 · 412 before",
    "left open      0 · 38 before",
    "PASS  nobody is charged twice",
  ],
  [ACCEPTANCE_OUTPUT.crash]: [
    "$ npm run break -- crash --times 500",
    "worker   killed 500 times, right after the charge",
    "next     found the saved key and asked the bank · 500 already paid",
    "charges  500 orders · 500 charges",
    "PASS  a killed worker never charges again",
  ],
  [ACCEPTANCE_OUTPUT.message]: [
    "$ npm run break -- early-message --times 500",
    "message  500 came before the answer, then once more",
    "closed   500 by the message · 0 by the answer",
    "dropped  500 second messages · payment already closed",
    "PASS  each payment is closed once",
  ],
  [ACCEPTANCE_OUTPUT.tabs]: [
    "$ npm run break -- two-tabs --times 200",
    "tabs      400 · two for each of 200 orders, paid together",
    "attempts  200 · the second tab found the first one",
    "PASS  200 orders, 200 charges",
  ],
  [ACCEPTANCE_OUTPUT.bankDownLimited]: [
    "$ npm run break -- bank-down --hours 3",
    "5 failures in a row   nothing is sent any more",
    "after two hours       2,140 orders cancelled · 2,140 emails arrived",
    "bank back             4,260 orders paid · once each",
    "PASS  nobody waits longer than two hours, nobody pays twice",
  ],
  [ACCEPTANCE_OUTPUT.bankDown]: [
    "$ npm run break -- bank-down --hours 1",
    "5 failures in a row   nothing is sent any more",
    "meanwhile             2,140 orders wait as “payment pending”",
    "bank back             2,140 orders paid · once each",
    "PASS  orders wait and nobody pays again",
  ],
  [ACCEPTANCE_OUTPUT.checkout]: [
    "$ npm run bench -- checkout --rps 400 --minutes 10",
    "checkouts    240,000 · 0 failed",
    "slowest 5 %  655 ms · 640 ms before",
    "PASS  under the 700 ms you agreed",
  ],
  [ACCEPTANCE_OUTPUT.dates]: [
    "$ npm test -- tests/invoicing/dates.test.ts",
    "✓ an invoice made at 20:00 UTC on 31 October says 1 Nov 2026 in Tokyo",
    "✓ the same invoice says 31 Oct 2026 in Berlin",
    "Tests  2 passed (2)",
  ],
  [ACCEPTANCE_OUTPUT.export]: [
    "$ npm test -- tests/export/large-export.test.ts",
    "✓ a 120,000-order export downloads completely  2.4 s",
    "Tests  1 passed (1)",
  ],
  [ACCEPTANCE_OUTPUT.exportSmall]: [
    "$ npm run bench -- export --orders 50",
    "before  0.1 s",
    "after   0.1 s",
  ],
  [ACCEPTANCE_OUTPUT.exportFile]: [
    "$ npm run export:diff -- --accounts 20",
    "20 files compared with the ones from before the fix",
    "same columns, same order, same lines",
  ],
}

/** What a flagship check kept as text: a line saying the output is illustrative, the demo runs no test. */
export const flagshipEvidenceText = (name: string): string =>
  OUTPUTS[name] !== undefined
    ? [...(OUTPUTS[name] as string[]), "", ILLUSTRATIVE_OUTPUT].join("\n")
    : `${name}\n\nIllustrative: the demo runs no scenario. A real run keeps its output here.`
