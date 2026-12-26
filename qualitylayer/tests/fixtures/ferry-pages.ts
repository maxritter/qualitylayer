// One small invented page in the ways a page can end up blank, and the ways it only looks like it could.

const page = (css: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Ferry timetable</title><style>:root{--ink:#20262e}[data-theme=dark]{--ink:#e9edf2}body{margin:0;color:var(--ink)}${css}</style></head><body>${body}</body></html>`

const TIMETABLE = "<h1>Ferry timetable</h1><p>The morning boat leaves at 08:15.</p>"

export const FERRY = {
  ordinary: page("", TIMETABLE),
  /** Its dark pictures have the class QualityLayer puts on the root. */
  darkPictures: page(
    ".dark{display:none}[data-theme=dark] .dark{display:block}[data-theme=dark] .light{display:none}",
    `${TIMETABLE}<p class="light">Day map</p><p class="dark">Night map</p>`,
  ),
  /** It hides itself in the dark theme, by its own words. */
  hiddenInDark: page("html[data-theme=dark] body{display:none}", TIMETABLE),
  /** Hidden until its script is done, and the script fails. */
  scriptStops: page(
    "body{opacity:0}body.ready{opacity:1}",
    `${TIMETABLE}<script>window.timetable.load();document.body.classList.add("ready")</script>`,
  ),
  /** The same, and its script says nothing of its failure. */
  scriptGivesUp: page(
    "body{opacity:0}body.ready{opacity:1}",
    `${TIMETABLE}<script>try{window.timetable.load();document.body.classList.add("ready")}catch{}</script>`,
  ),
  drawsLate: page(
    "",
    `<div id="app"></div><script>setTimeout(()=>{document.getElementById("app").innerHTML=${JSON.stringify(TIMETABLE).replaceAll("</", "<\\/")}},800)</script>`,
  ),
}
