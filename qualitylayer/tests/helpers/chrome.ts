// The browser driver lives with the scripts, so release checks run without the tests folder.
import {
  type Browser,
  launchChrome as launch,
  PAGE_WAIT_FACTOR,
  type Page,
} from "../../scripts/chrome.ts"
import { TOUR_CONTENT_REVISION } from "../../src/ui/tour/session.ts"

export * from "../../scripts/chrome.ts"

/**
 * The address a browser opens to be signed in to a Cockpit. The App takes no key in its address:
 * the key goes in a header to `/api/pair`, which answers a one-use code, and the browser opens
 * `/pair/<code>` (the route after it, as `#/...`). A test names the page as it always did
 * (`${base}/?token=${token}&in=app#/task/...`); this turns that into the paired address.
 */
export async function pairedUrl(url: string): Promise<string> {
  const target = new URL(url)
  const token = target.searchParams.get("token")
  if (token === null) return url
  target.searchParams.delete("token")
  const base = target.origin
  const response = await fetch(`${base}/api/pair`, {
    method: "POST",
    headers: { "x-qualitylayer-token": token, origin: base, "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) throw new Error(`pairing the browser failed: ${response.status}`)
  const { code } = (await response.json()) as { code: string }
  const query = target.searchParams.toString()
  return `${base}/pair/${code}${query === "" ? "" : `?${query}`}${target.hash}`
}

type Controls = Pick<Page, "evaluate" | "waitFor" | "click">
const originalControls = new WeakMap<Page, Controls>()
const entryGate = `(() => {
  if (document.querySelector('[data-testid=tour]')) return 'tour';
  const welcome = document.querySelector('[data-testid=blocked]');
  const button = welcome?.querySelector('.foot button');
  return welcome?.querySelector('h1')?.textContent.trim() === 'QualityLayer in this browser' && button && !button.disabled && !welcome.querySelector('[role=alert]') ? 'welcome' : '';
})()`
export const navigationChanged = (error: unknown) =>
  /Inspected target navigated or closed|Execution context was destroyed|Cannot find context/.test(
    String(error),
  )

async function actOnEntryGate(page: Controls, gate: string) {
  if (gate === "tour") {
    await page.click('[data-testid="tour"] button.skip')
    await page.waitFor(
      "!document.querySelector('[data-testid=tour]')&&!new URL(location.href).searchParams.has('tour')",
      10_000 * PAGE_WAIT_FACTOR,
    )
  } else if (gate === "welcome") {
    await page.click('[data-testid="blocked"] .foot button')
    await page.waitFor(
      "document.querySelector('[data-testid=blocked] h1')?.textContent.trim()!=='QualityLayer in this browser'",
      10_000 * PAGE_WAIT_FACTOR,
    )
  }
}

/** Passes the entry gates (welcome, a tour a test opened) until the App's shell stands with no tour. */
export async function skipAppTour(page: Page): Promise<void> {
  const raw = originalControls.get(page) ?? page
  const until = Date.now() + 10_000 * PAGE_WAIT_FACTOR
  const done = `!document.querySelector('[data-testid=tour]')&&!new URL(location.href).searchParams.has('tour')&&document.querySelector('[data-testid=shell]')`
  while (Date.now() < until) {
    try {
      await raw.waitFor(`(${entryGate})||(${done})`, Math.max(1, until - Date.now()))
      const gate = await raw.evaluate<string>(entryGate)
      if (!gate) return
      await actOnEntryGate(raw, gate)
    } catch (error) {
      if (!navigationChanged(error)) throw error
    }
  }
  throw new Error("The real App entry did not settle after its visible welcome/tour controls")
}

function normalAppReadiness(page: Page): Page {
  const wrapped: Page = { ...page }
  const raw: Controls = {
    evaluate: page.evaluate.bind(page),
    waitFor: page.waitFor.bind(page),
    click: page.click.bind(page),
  }
  originalControls.set(wrapped, raw)
  wrapped.waitFor = async (expression, ms = 30_000 * PAGE_WAIT_FACTOR) => {
    const until = Date.now() + ms
    while (Date.now() < until) {
      try {
        await raw.waitFor(
          `(${entryGate})||(${expression.trim().replace(/;+$/, "")})`,
          Math.max(1, until - Date.now()),
        )
        const gate = await raw.evaluate<string>(entryGate)
        if (!gate) return
        await actOnEntryGate(raw, gate)
      } catch (error) {
        if (!navigationChanged(error)) throw error
      }
    }
    throw new Error(`App readiness did not reach the requested browser assertion within ${ms}ms`)
  }
  wrapped.click = async (selector) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`
    await wrapped.waitFor(target, 5000 * PAGE_WAIT_FACTOR)
    try {
      await raw.click(selector)
    } catch (error) {
      if (!(await raw.evaluate<string>(entryGate))) throw error
      await wrapped.waitFor(target, 5000 * PAGE_WAIT_FACTOR)
      await raw.click(selector)
    }
  }
  return wrapped
}

/** `launchChrome`, whose pages open a `?token=` address by pairing first. */
export async function launchChrome(
  executable: Parameters<typeof launch>[0],
  options?: Parameters<typeof launch>[1],
  behavior: { keepTour?: boolean } = {},
): Promise<Browser> {
  const browser = await launch(executable, options)
  const open = browser.open.bind(browser)
  // The first-run tour starts by itself at Home and navigates the page away, which races any raw
  // `evaluate` a test makes after `open`. Unless a test asks for the tour, the page starts with it
  // seen, as it is for everyone after their first visit; the readiness wrapper still handles the rest.
  const seen = `try{localStorage.setItem('ql-tour-content-revision-v1',${JSON.stringify(TOUR_CONTENT_REVISION)})}catch{}`
  browser.open = async (url, beforeLoad) => {
    const tour = behavior.keepTour || new URL(url).searchParams.has("tour")
    const scripts = [tour ? undefined : seen, beforeLoad].filter(Boolean).join("\n;\n")
    const page = await open(await pairedUrl(url), scripts || undefined)
    return tour ? page : normalAppReadiness(page)
  }
  return browser
}
