// What only a drawn page can tell, asked after its picture: whether it still answers, whether it shows
// anything, whether it stays light in the dark theme, and what its boxes cut off.

import { PAGE_CUTS, type PageCut } from "../core/artifact/page-cut.ts"
import { PAGE_PAINT, type PagePaint } from "../core/artifact/page-paint.ts"
import type { diagnosticsCollector, ShotSpec } from "./render-diagnostics.ts"
import { LIGHT_GROUND_SCRIPT } from "./render-scripts.ts"

/** The window a page is drawn in. */
export const WINDOW_HEIGHT = 900

export type EvalFn = <T>(expression: string) => Promise<T>

/**
 * The responsiveness probe: a moment for scripts that start after the picture (a lazy section, an
 * observer), then the time a trivial evaluation may take. A healthy page answers in milliseconds.
 */
const PROBE_SETTLE_MS = 750
const PROBE_ANSWER_MS = 2_000
/** A page that shows nothing yet may still draw itself: it is looked at again until then. */
const DRAWS_WITHIN_MS = 2_000
/** Every side of every switch is laid out and measured in one question. */
const CUTS_WITHIN_MS = 15_000

/** The work's answer, or `late` after `ms`. The timer goes with the answer: it would hold a finished command open. */
async function within<T, L>(work: Promise<T>, ms: number, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const over = new Promise<L>((resolve) => {
    timer = setTimeout(() => resolve(late), ms)
  })
  return Promise.race([work, over]).finally(() => clearTimeout(timer))
}

async function answers(evaluate: EvalFn): Promise<boolean> {
  // A script that keeps the main thread busy (often one reacting to its own DOM changes) still
  // draws a picture, but the viewer can neither scroll it nor stop it using a whole CPU core.
  await Bun.sleep(PROBE_SETTLE_MS)
  const answered = evaluate<number>("1").then(
    () => true,
    () => true,
  )
  return within(answered, PROBE_ANSWER_MS, false)
}

/** What the page shows once it has drawn itself, at once when it shows something; null without an answer. */
async function settledPaint(evaluate: EvalFn): Promise<PagePaint | null> {
  const until = Date.now() + DRAWS_WITHIN_MS
  for (;;) {
    const paint = await within(evaluate<PagePaint>(`${PAGE_PAINT}()`), PROBE_ANSWER_MS, null)
    if (paint === null || paint.shows || Date.now() > until) return paint
    await Bun.sleep(100)
  }
}

/** False without an answer. */
async function probeCuts(
  evaluate: EvalFn,
  collector: ReturnType<typeof diagnosticsCollector>,
): Promise<boolean> {
  const cuts = await within(evaluate<PageCut[]>(`${PAGE_CUTS}()`), CUTS_WITHIN_MS, null)
  if (cuts === null) collector.mark({ unresponsive: true })
  else if (cuts?.length) collector.mark({ cuts })
  return cuts !== null
}

/** How wide the page is where a person has to scroll it sideways; 0 where it fits or hides the rest. */
const WIDE_SCRIPT = `(() => {
  const root = document.documentElement;
  const hides = [root, document.body].some((el) => el && /^(?:hidden|clip)$/.test(getComputedStyle(el).overflowX));
  return !hides && root.scrollWidth > root.clientWidth + 1 ? root.scrollWidth : 0;
})()`

/** A page that gets taller by more than its window does never fits one as tall as itself, which is what the App gives it. */
async function probeGrowth(
  evaluate: EvalFn,
  resize: (height: number) => Promise<unknown>,
  collector: ReturnType<typeof diagnosticsCollector>,
): Promise<void> {
  const before = await evaluate<number>("document.documentElement.scrollHeight")
  await resize(WINDOW_HEIGHT * 2)
  const after = await evaluate<number>(
    "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(document.documentElement.scrollHeight))))",
  )
  if (after - before > WINDOW_HEIGHT + 1) collector.mark({ grows: [before, after] })
}

/** False once the page stopped answering: then nothing more can be asked. */
export async function probeAfterPicture(
  evaluate: EvalFn,
  spec: ShotSpec,
  collector: ReturnType<typeof diagnosticsCollector>,
  resize: (height: number) => Promise<unknown>,
): Promise<boolean> {
  if (spec.probeResponsive) {
    if (!(await answers(evaluate))) {
      collector.mark({ unresponsive: true })
      return false
    }
    if (spec.theme === "dark" && (await evaluate<boolean>(LIGHT_GROUND_SCRIPT)))
      collector.mark({ staysLight: true })
  }
  if (spec.probeBlank && !(await probeBlank(evaluate, collector))) return false
  if (spec.probeCuts) {
    const wide = await evaluate<number>(WIDE_SCRIPT)
    if (wide > 0) collector.mark({ wide })
    if (!(await probeCuts(evaluate, collector))) return false
  }
  // Last, because it changes the page's window.
  if (spec.probeResponsive)
    await within(probeGrowth(evaluate, resize, collector), CUTS_WITHIN_MS, null)
  return true
}

async function probeBlank(
  evaluate: EvalFn,
  collector: ReturnType<typeof diagnosticsCollector>,
): Promise<boolean> {
  const paint = await settledPaint(evaluate)
  if (paint === null) {
    collector.mark({ unresponsive: true })
    return false
  }
  if (paint.content && !paint.shows) collector.mark({ blank: paint.cause ?? "" })
  return true
}
