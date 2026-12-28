// What only a drawn page can tell, asked after its picture: whether it still answers, whether it shows
// anything, whether it stays light in the dark theme, and what its boxes cut off.

import { PAGE_CUTS, type PageCut } from "../core/artifact/page-cut.ts"
import { PAGE_PAINT, type PagePaint } from "../core/artifact/page-paint.ts"
import type { diagnosticsCollector, ShotSpec } from "./render-diagnostics.ts"
import { LIGHT_GROUND_SCRIPT } from "./render-scripts.ts"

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

async function answers(evaluate: EvalFn): Promise<boolean> {
  // A script that keeps the main thread busy (often one reacting to its own DOM changes) still
  // draws a picture, but the viewer can neither scroll it nor stop it using a whole CPU core.
  await Bun.sleep(PROBE_SETTLE_MS)
  return Promise.race([
    evaluate<number>("1").then(
      () => true,
      () => true,
    ),
    Bun.sleep(PROBE_ANSWER_MS).then(() => false),
  ])
}

/** What the page shows once it has drawn itself, at once when it shows something; null without an answer. */
async function settledPaint(evaluate: EvalFn): Promise<PagePaint | null> {
  const until = Date.now() + DRAWS_WITHIN_MS
  for (;;) {
    const paint = await Promise.race([
      evaluate<PagePaint>(`${PAGE_PAINT}()`),
      Bun.sleep(PROBE_ANSWER_MS).then(() => null),
    ])
    if (paint === null || paint.shows || Date.now() > until) return paint
    await Bun.sleep(100)
  }
}

/** False without an answer. */
async function probeCuts(
  evaluate: EvalFn,
  collector: ReturnType<typeof diagnosticsCollector>,
): Promise<boolean> {
  const cuts = await Promise.race([
    evaluate<PageCut[]>(`${PAGE_CUTS}()`),
    Bun.sleep(CUTS_WITHIN_MS).then(() => null),
  ])
  if (cuts === null) collector.mark({ unresponsive: true })
  else if (cuts?.length) collector.mark({ cuts })
  return cuts !== null
}

/** False once the page stopped answering: then nothing more can be asked. */
export async function probeAfterPicture(
  evaluate: EvalFn,
  spec: ShotSpec,
  collector: ReturnType<typeof diagnosticsCollector>,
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
  return !spec.probeCuts || probeCuts(evaluate, collector)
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
