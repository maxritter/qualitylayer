// The App's eye inside every page it frames. It runs before the page's own scripts, waits until the page
// has settled and then says once whether anything shows; while nothing does, it keeps looking.

import { PAGE_PAINT } from "../../core/artifact/page-paint.ts"
import { SET_PAGE_THEME } from "../../core/artifact/page-theme.ts"

export type PageTheme = "light" | "dark"

/** A page that shows nothing, and what is known about it. */
export type PageTrouble = {
  theme?: PageTheme
  /** The other theme, when the page shows there. */
  other?: PageTheme
  /** The first error of its scripts. */
  error?: string
  /** The page's root or body hides it, and the rule that does. */
  cause?: string
  /** It never answered: a script holds it, or it did not load. */
  silent?: true
}

/** After its load, time for a page that draws itself. */
const SETTLE_MS = 2_000
/** A page whose load never ends (it stopped it itself) is looked at all the same. */
const LOADS_WITHIN_MS = 6_000

export const PAGE_WATCH = `<script data-ql>(() => {
  const paint = ${PAGE_PAINT}, setTheme = ${SET_PAGE_THEME};
  let error, settled = Infinity, timer = 0, said = "", trying = false, unseen = false;
  const say = (state, more) => parent.postMessage(Object.assign({ type: "ql:paint", state }, more), "*");
  const wear = (theme) => { setTheme(theme); dispatchEvent(new CustomEvent("ql:artifact-mode", { detail: { theme } })); };
  const showsIn = (other, theme) => {
    trying = true;
    try { wear(other); return paint().shows; } finally { wear(theme); trying = false; }
  };
  const lookIn = (ms) => { clearTimeout(timer); timer = setTimeout(look, Math.max(ms, settled - Date.now())); };
  const look = () => {
    unseen = document.hidden || !document.documentElement.clientWidth;
    if (unseen) { say("unseen"); return; }
    const now = paint(), blank = now.content && !now.shows, theme = document.documentElement.dataset.theme;
    if (blank) lookIn(500);
    if (said === blank + "|" + theme) return;
    said = blank + "|" + theme;
    if (!blank) { say("drawn"); return; }
    const other = theme === "dark" ? "light" : theme === "light" ? "dark" : undefined;
    say("blank", { theme, error, cause: now.cause, other: other && showsIn(other, theme) ? other : undefined });
  };
  const again = () => { if (unseen) lookIn(${SETTLE_MS}); };
  addEventListener("error", (event) => { error = error || event.message; });
  const loaded = () => { if (settled === Infinity) { settled = Date.now() + ${SETTLE_MS}; lookIn(0); } };
  addEventListener("load", loaded);
  setTimeout(loaded, ${LOADS_WITHIN_MS});
  addEventListener("ql:artifact-mode", () => { if (!trying && settled < Infinity) lookIn(300); });
  addEventListener("visibilitychange", again);
  addEventListener("resize", again);
})();</script>`

const theme = (value: unknown): PageTheme | undefined =>
  value === "light" || value === "dark" ? value : undefined

const line = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, 300) : undefined

const known = <T extends object>(facts: T) =>
  Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]?: NonNullable<T[K]>
  }

/** What the page said of itself: trouble, or null when it shows or nobody looks; undefined for any other message. */
export function readPaint(data: unknown): PageTrouble | null | undefined {
  const said = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>
  if (said.type !== "ql:paint") return undefined
  if (said.state !== "blank") return null
  return known({
    theme: theme(said.theme),
    other: theme(said.other),
    error: line(said.error)?.replace(/^Uncaught /, ""),
    cause: line(said.cause),
  })
}
