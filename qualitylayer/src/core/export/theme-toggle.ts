import { SET_PAGE_THEME } from "../artifact/page-theme.ts"

const DARK_ICON =
  '<svg class="ql-theme-ic ql-theme-moon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
const LIGHT_ICON =
  '<svg class="ql-theme-ic ql-theme-sun" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>'

/** True when the document already declares its own light/dark theme switch. */
export function hasExistingThemeToggle(html: string): boolean {
  return (
    /\bdata-ql-theme-toggle\b/i.test(html) ||
    /\bid\s*=\s*["']theme-toggle["']/i.test(html) ||
    /\bclass\s*=\s*["'][^"']*\btheme-toggle\b[^"']*["']/i.test(html)
  )
}

/** Pure-CSS styles for zero-JS App HTML exports (`script-src 'none'`). */
export const APP_EXPORT_THEME_CSS =
  ".ql-theme-input{position:fixed;top:0;right:0;width:1px;height:1px;opacity:0;margin:0;pointer-events:none}" +
  ".ql-theme-toggle{position:fixed;top:16px;right:16px;z-index:2147483647;display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 16px;border-radius:999px;border:1px solid rgba(23,23,23,.16);background:rgba(255,255,255,.94);color:#171717;font:500 14px/1 system-ui,sans-serif;cursor:pointer;user-select:none;box-shadow:0 2px 8px rgba(0,0,0,.08);backdrop-filter:blur(8px)}" +
  ".ql-theme-toggle:hover{background:#f6f5f3;border-color:rgba(23,23,23,.26)}" +
  ".ql-theme-toggle:active{transform:translateY(1px)}" +
  ".ql-theme-input:focus-visible+.ql-theme-toggle{outline:2px solid #2563eb;outline-offset:2px}" +
  ".ql-theme-sun,.ql-theme-label-light{display:none}" +
  ".ql-theme-input:checked+.ql-theme-toggle{background:rgba(24,24,27,.94);border-color:rgba(255,255,255,.18);color:#f4f4f5;box-shadow:0 2px 8px rgba(0,0,0,.35)}" +
  ".ql-theme-input:checked+.ql-theme-toggle:hover{background:#27272a;border-color:rgba(255,255,255,.3)}" +
  ".ql-theme-input:checked+.ql-theme-toggle .ql-theme-moon,.ql-theme-input:checked+.ql-theme-toggle .ql-theme-label-dark{display:none}" +
  ".ql-theme-input:checked+.ql-theme-toggle .ql-theme-sun,.ql-theme-input:checked+.ql-theme-toggle .ql-theme-label-light{display:inline}" +
  "html:has(#ql-export-theme:checked){color-scheme:dark;background:#111318;color:#e6eaf2}" +
  "html:has(#ql-export-theme:checked) .document:not(.artifact-page) td,html:has(#ql-export-theme:checked) .document:not(.artifact-page) th{border-color:#353b48}" +
  "html:has(#ql-export-theme:checked) .document:not(.artifact-page) a{color:#93c5fd}" +
  "html:has(#ql-export-theme:checked) .document:not(.artifact-page) code,html:has(#ql-export-theme:checked) .document:not(.artifact-page) pre{background:#1a1f29;color:#e6eaf2}" +
  "@media print{.ql-theme-input,.ql-theme-toggle{display:none!important}}"

/** Pure-CSS accessible toggle markup for zero-JS App HTML exports. */
export const APP_EXPORT_THEME_CONTROL =
  '<input type="checkbox" id="ql-export-theme" class="ql-theme-input" aria-label="Switch between light and dark mode">' +
  `<label for="ql-export-theme" class="ql-theme-toggle" data-ql-theme-toggle title="Switch between light and dark mode">${DARK_ICON}${LIGHT_ICON}<span class="ql-theme-label-dark">Dark mode</span><span class="ql-theme-label-light">Light mode</span></label>`

const CLI_TOGGLE_STYLE =
  "<style data-ql-theme-toggle-style>" +
  // At the bottom: a page keeps its own controls at the top right.
  ".ql-theme-toggle{position:fixed;bottom:16px;right:16px;z-index:2147483647;display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 16px;border-radius:999px;border:1px solid rgba(23,23,23,.16);background:rgba(255,255,255,.94);color:#171717;font:500 14px/1 system-ui,sans-serif;cursor:pointer;user-select:none;box-shadow:0 2px 8px rgba(0,0,0,.08);backdrop-filter:blur(8px)}" +
  ".ql-theme-toggle:hover{background:#f6f5f3;border-color:rgba(23,23,23,.26)}" +
  ".ql-theme-toggle:active{transform:translateY(1px)}" +
  ".ql-theme-toggle:focus-visible{outline:2px solid #2563eb;outline-offset:2px}" +
  '.ql-theme-toggle[aria-pressed="true"]{background:rgba(24,24,27,.94);border-color:rgba(255,255,255,.18);color:#f4f4f5;box-shadow:0 2px 8px rgba(0,0,0,.35)}' +
  '.ql-theme-toggle[aria-pressed="true"]:hover{background:#27272a;border-color:rgba(255,255,255,.3)}' +
  ".ql-theme-toggle .ql-theme-sun,.ql-theme-toggle .ql-theme-label-light{display:none}" +
  '.ql-theme-toggle[aria-pressed="true"] .ql-theme-moon,.ql-theme-toggle[aria-pressed="true"] .ql-theme-label-dark{display:none}' +
  '.ql-theme-toggle[aria-pressed="true"] .ql-theme-sun,.ql-theme-toggle[aria-pressed="true"] .ql-theme-label-light{display:inline}' +
  "@media print{.ql-theme-toggle{display:none!important}}" +
  "</style>"

const CLI_TOGGLE_SNIPPET =
  `${CLI_TOGGLE_STYLE}<button type="button" class="ql-theme-toggle" data-ql-theme-toggle aria-label="Switch between light and dark mode" aria-pressed="false" title="Switch between light and dark mode">${DARK_ICON}${LIGHT_ICON}<span class="ql-theme-label-dark">Dark mode</span><span class="ql-theme-label-light">Light mode</span></button>` +
  "<script>(function(){" +
  'var btn=document.querySelector("[data-ql-theme-toggle]");if(!btn)return;' +
  'if(window.parent!==window){btn.hidden=true;btn.style.display="none";return;}' +
  'var key="ql-export-theme";' +
  'function saved(){try{var v=localStorage.getItem(key);return v==="dark"||v==="light"?v:null}catch(_){return null}}' +
  `function apply(t,persist){${SET_PAGE_THEME}(t);` +
  'btn.setAttribute("aria-pressed",t==="dark"?"true":"false");if(persist){try{localStorage.setItem(key,t)}catch(_){}}try{window.dispatchEvent(new CustomEvent("ql:artifact-mode",{detail:{theme:t}}))}catch(_){}}' +
  'var initial=saved()||(document.documentElement.dataset.theme==="dark"?"dark":document.documentElement.dataset.theme==="light"?"light":document.documentElement.classList.contains("dark")?"dark":(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"));' +
  "apply(initial,false);" +
  'btn.addEventListener("click",function(){apply(document.documentElement.dataset.theme==="dark"?"light":"dark",true)});' +
  "})();</script>"

/** The page names a dark look that `data-theme`, the `dark` class or `color-scheme` on its root turns on, as
 * the App does. `.dark` alone is often just a dark band on the page: it counts when it sets tokens. */
const DARK_LOOK = /\[data-theme|light-dark\(|ql:artifact-mode|(?:html|:root)\.dark\b/
const DARK_RULE = /(?<![\w-])\.dark\s*\{/
const SETS_TOKEN = /(?<![\w-])\w*(?:-\w+)*--[\w-]+\s*:/

const hasDarkLook = (html: string): boolean =>
  DARK_LOOK.test(html) ||
  html.split("}").some((rule) => {
    const dark = DARK_RULE.exec(rule)
    return dark !== null && SETS_TOKEN.test(rule.slice(dark.index + dark[0].length))
  })

/** The page's script sets the theme itself, by its own button or its own rule. */
const SETS_THEME =
  /dataset\.theme\s*=[^=]|setAttribute\(\s*["']data-theme|classList\.(?:toggle|add|remove)\(\s*["']dark["']/

/** Whether a light and dark switch belongs on the page: it has both looks and nothing of its own that
 * chooses. A page that only asks the system (`prefers-color-scheme`) keeps following the system. */
export const takesThemeSwitch = (html: string): boolean =>
  hasDarkLook(html) &&
  !hasExistingThemeToggle(html) &&
  (html.includes("ql:artifact-mode") || !SETS_THEME.test(html))

export const injectInteractiveThemeToggle = (html: string): string =>
  takesThemeSwitch(html) ? withInteractiveThemeToggle(html) : html

export const withInteractiveThemeToggle = (html: string): string =>
  beforeBodyEnd(html, CLI_TOGGLE_SNIPPET)

/** Adds markup as the page's last content. A `</body>` counts only when it closes the page: one inside a
 * script's text or an embedded page has more behind it, and then the end of the file is the place. */
export function beforeBodyEnd(html: string, added: string): string {
  const last = [...html.matchAll(/<\/body\s*>/gi)].at(-1)
  if (!last) return `${html}${added}`
  const behind = html.slice(last.index + last[0].length).replace(/<!--[\s\S]*?-->/g, "")
  return behind.trim().replace(/^<\/html\s*>$/i, "") === ""
    ? `${html.slice(0, last.index)}${added}${html.slice(last.index)}`
    : `${html}${added}`
}
