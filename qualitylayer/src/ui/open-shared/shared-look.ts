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

export function inAppTheme(html: string, theme: "light" | "dark"): string {
  const answered = html.replace(ASKS, (_, asked: string) =>
    asked.toLowerCase() === theme ? ALWAYS : NEVER,
  )
  const told = `<script data-ql>${SET_PAGE_THEME}(${JSON.stringify(theme)});${ESCAPES}</script>`
  return injectHead(answered, `${told}${NO_SWITCH}`)
}
