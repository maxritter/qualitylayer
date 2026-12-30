// A page's states a picture is taken in: `evidence shot --click <selector>` clicks through, in
// order, to the dialog or state a planned screen shows, then waits for `--wait-for` and the cropped part.

/** The most clicks one picture takes: a state is a few steps away, not a script. */
export const MAX_CLICKS = 5

/** How long a click waits for its target: a page may draw it after it loaded. */
const CLICK_WAIT_MS = 5000

type Evaluate = <T>(expression: string) => Promise<T>

const nextFrames =
  "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"

/** Clicks the selector's first element once it is there, shown and enabled; false after `ms`. */
const click = (selector: string, ms: number) => `(async () => {
  const selector = ${JSON.stringify(selector)}
  if (selector.length > 512) return false
  const until = Date.now() + ${Math.max(1, ms)}
  try {
    for (;;) {
      const e = document.querySelector(selector)
      const r = e instanceof HTMLElement && !e.hasAttribute("disabled") && e.getBoundingClientRect()
      if (r && r.width > 0 && r.height > 0) {
        e.click()
        return true
      }
      if (Date.now() >= until) return false
      await new Promise(r => setTimeout(r, 40))
    }
  } catch (_) { return false }
})()`

/** Resolves once the selector's element is shown, or after `ms`. */
const shown = (selector: string, ms: number) => `(async () => {
  const until = Date.now() + ${Math.max(1, ms)}
  while (Date.now() < until) {
    const e = document.querySelector(${JSON.stringify(selector)})
    if (e && e.getBoundingClientRect().width > 0) return true
    await new Promise(r => setTimeout(r, 40))
  }
  return false
})()`

/** Click through `spec.clicks`; throws naming the first target that is missing, hidden or disabled. */
export async function openStates(
  evaluate: Evaluate,
  spec: { clicks?: string[]; waitFor?: string; crop?: string } | undefined,
  deadline: number,
): Promise<void> {
  const clicks = spec?.clicks ?? []
  if (clicks.length > MAX_CLICKS)
    throw new Error(
      `at most ${MAX_CLICKS} clicks are taken; for a state further in, take the picture yourself and add it with \`qualitylayer evidence add <file>\``,
    )
  if (clicks.length === 0) return
  const left = () => deadline - Date.now()
  for (const selector of clicks) {
    if (!(await evaluate<boolean>(click(selector, Math.min(CLICK_WAIT_MS, left())))))
      throw new Error(`click selector ${selector} unavailable`)
    await evaluate(nextFrames)
  }
  // What a click opens may mount a moment later.
  if (spec?.waitFor && !(await evaluate<boolean>(shown(spec.waitFor, left()))))
    throw new Error(`selector ${spec.waitFor} unavailable after the clicks`)
  if (spec?.crop) await evaluate(shown(spec.crop, Math.min(3000, left())))
}

/** Every `--click <selector>` in the arguments, in the order given. */
export function clicksOf(args: string[]): string[] {
  const found: string[] = []
  for (let i = 0; i < args.length; i++) {
    const value = args[i + 1]
    if (args[i] !== "--click" || value === undefined || value.startsWith("--")) continue
    if (value.trim() !== "") found.push(value)
    i++
  }
  return found
}

/** The `clicks` option of a picture: nothing without a `--click`. */
export function clickOptions(args: string[]): { clicks?: string[] } {
  const clicks = clicksOf(args)
  return clicks.length > 0 ? { clicks } : {}
}
