// A shared page as the App's own preview shows it: in the App's theme and without the file's switch, which
// is for a reader who has the file alone. The page may carry a policy that runs no script, so its question
// for the system is answered in its text; the scripts here stand before that policy.

import { SET_PAGE_THEME } from "../../core/artifact/page-theme.ts"
import { injectHead } from "../artifact/artifact-frame-source.ts"

// `(max-width:0px)` would be true in a frame that has no width yet, which is when the file's theme script asks.
const ALWAYS = "(min-width:0px)"
const NEVER = "(max-width:-1px)"
const ASKS = /\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi
const NO_SWITCH = "<style data-ql>.ql-theme-toggle,.ql-theme-input{display:none!important}</style>"
const ESCAPES = `addEventListener("keydown",(e)=>{if(e.key==="Escape")parent.postMessage({type:"ql:artifact",kind:"key",key:"Escape"},"*")})`

/** The page with its question for the system's theme answered in its text, for a frame no script runs in. */
export const inTheme = (html: string, theme: "light" | "dark"): string =>
  html.replace(ASKS, (_, asked: string) => (asked.toLowerCase() === theme ? ALWAYS : NEVER))

/** Whether the page shows something before a script of its own draws it. */
export function drawsWithoutScript(html: string): boolean {
  const { body } = new DOMParser().parseFromString(html, "text/html")
  for (const silent of body.querySelectorAll("script, style, noscript, template")) silent.remove()
  return (
    body.querySelector("img, svg, picture, video") !== null ||
    (body.textContent ?? "").trim() !== ""
  )
}

export function inAppTheme(html: string, theme: "light" | "dark"): string {
  const told = `<script data-ql>${SET_PAGE_THEME}(${JSON.stringify(theme)});${ESCAPES}</script>`
  return injectHead(inTheme(html, theme), `${told}${NO_SWITCH}`)
}
