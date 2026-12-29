import { inCode } from "../src/core/text-boundaries.ts"
import type { BrowserError } from "./chrome.ts"

// biome-ignore lint/suspicious/noExplicitAny: DevTools replies are untyped JSON
export type DevtoolsSend = (method: string, params?: object, sessionId?: string) => Promise<any>

function controlReadyScript(selector: string, visible: boolean): string {
  return `(() => {
    const el = document.querySelector(${inCode(selector)})
    if (!el || el.disabled || el.closest('[inert]')) return false
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (!r.width || !r.height) return false
    if (x < 0 || x >= innerWidth || y < 0 || y >= innerHeight) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
      return false
    }
    for (let parent = el; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      if (style.visibility === 'hidden' || (${visible} && style.opacity === '0')) return false
    }
    return el.contains(document.elementFromPoint(x, y))
  })()`
}

function controlDiagnoseScript(selector: string): string {
  return `(() => {
    const name = n => n ? n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') +
      (n.dataset?.testid ? '[data-testid=' + n.dataset.testid + ']' : '') +
      (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\\s+/).slice(0, 4).join('.') : '') : 'nothing'
    const box = r => '(' + [r.left, r.top, r.width, r.height].map(v => Math.round(v)).join(',') + ')'
    const el = document.querySelector(${inCode(selector)})
    if (!el) return 'control missing'
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const hit = document.elementFromPoint(x, y)
    return 'rect ' + box(r) + ' in viewport ' + innerWidth + 'x' + innerHeight +
      (el.disabled ? ', disabled' : '') + (el.closest('[inert]') ? ', inert' : '') +
      ', hit ' + name(hit) + (hit ? ' ' + box(hit.getBoundingClientRect()) : '') +
      (hit && hit.parentElement ? ' in ' + name(hit.parentElement) : '')
  })()`
}

function controlPointScript(selector: string, diagnose: string): string {
  return `(() => {
    const el = document.querySelector(${inCode(selector)})
    if (!el) throw new Error('Control missing: ' + ${inCode(selector)})
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden' || el.disabled)
      throw new Error('Control hidden or disabled: ' + ${inCode(selector)})
    if (!el.contains(document.elementFromPoint(x, y)))
      throw new Error('Control covered: ' + ${inCode(selector)} + '; ' + ${diagnose})
    return { x, y }
  })()`
}

const TWO_FRAMES = "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))"

export async function waitForPageExpression(options: {
  expression: string
  ms: number
  isAfterKey: () => boolean
  activate: () => Promise<void>
  evaluate: <T>(expression: string) => Promise<T>
  send: DevtoolsSend
  sessionId: string
  errorEvents: BrowserError[]
}): Promise<void> {
  const { expression, ms, isAfterKey, activate, evaluate, send, sessionId, errorEvents } = options
  const until = Date.now() + ms
  let pause = 10
  while (Date.now() < until) {
    if (
      isAfterKey() &&
      (await evaluate<string>("document.visibilityState").catch(() => "")) === "hidden"
    )
      await activate()
    if (await evaluate<boolean>(`Promise.resolve(${expression}).then(Boolean)`).catch(() => false))
      return
    await Bun.sleep(pause)
    pause = Math.min(pause * 2, 100)
  }
  const body = await evaluate<string>("document.body?.innerText.slice(0, 1000) ?? ''")
  if (process.env.QUALITYLAYER_SHOT) {
    const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId)
    await Bun.write(
      `${process.env.QUALITYLAYER_SHOT}-failure-${Date.now()}.png`,
      Buffer.from(String(shot.data), "base64"),
    )
  }
  const seen = errorEvents.map(({ text, url }) => (url ? `${text} [${url}]` : text))
  throw new Error(
    `the page never showed ${expression}; it shows: ${body}; errors: ${seen.join(" | ")}`,
  )
}

export async function positionControl(options: {
  selector: string
  sessionId: string
  waitFactor: number
  nextId: () => number
  send: DevtoolsSend
  evaluate: <T>(expression: string) => Promise<T>
  waitFor: (expression: string, ms?: number) => Promise<void>
  activate: () => Promise<void>
}): Promise<{ x: number; y: number }> {
  const { selector, sessionId, waitFactor, nextId, send, evaluate, waitFor, activate } = options
  await activate()
  await evaluate(`(() => {
    const el = document.querySelector(${inCode(selector)})
    if (!el) throw new Error('Control missing: ' + ${inCode(selector)})
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    return ${TWO_FRAMES}
  })()`)
  const diagnose = controlDiagnoseScript(selector)
  const settle = async (visible: boolean) => {
    try {
      await waitFor(controlReadyScript(selector, visible), 5000 * waitFactor)
    } catch (cause) {
      const seen = await evaluate<string>(diagnose).catch(() => "unknown")
      throw new Error(`Control never clickable: ${selector}; ${seen}`, { cause })
    }
  }
  await settle(false)
  const pointOf = () => evaluate<{ x: number; y: number }>(controlPointScript(selector, diagnose))
  let point = await pointOf()
  const pointer = `__qlNativePointer${nextId()}`
  await evaluate(`(() => {
    const state = {seen:false,x:0,y:0};
    const moved = event => {
      const el = document.querySelector(${inCode(selector)});
      state.seen = event.isTrusted && !!el?.contains(event.target);
      state.x = event.clientX; state.y = event.clientY;
    };
    document.addEventListener('mousemove', moved, true);
    window[${inCode(pointer)}] = {state,remove:()=>document.removeEventListener('mousemove',moved,true)};
  })()`)
  try {
    await send(
      "Input.dispatchMouseEvent",
      { type: "mouseMoved", ...point, button: "none", buttons: 0 },
      sessionId,
    )
    await evaluate(TWO_FRAMES)
    await settle(true)
    const positionedBy = Date.now() + 5000 * waitFactor
    for (;;) {
      point = await pointOf()
      await send(
        "Input.dispatchMouseEvent",
        { type: "mouseMoved", ...point, button: "none", buttons: 0 },
        sessionId,
      )
      await evaluate(TWO_FRAMES)
      const hovered = await evaluate<boolean>(`(() => {
        const el=document.querySelector(${inCode(selector)});
        if(el?.tagName==='IFRAME') return true;
        const state=window[${inCode(pointer)}]?.state;
        return state?.seen && Math.abs(state.x-${point.x})<1 && Math.abs(state.y-${point.y})<1;
      })()`)
      const current = await pointOf()
      if (hovered && Math.abs(current.x - point.x) < 1 && Math.abs(current.y - point.y) < 1) break
      if (Date.now() >= positionedBy)
        throw new Error(`Native pointer did not reach a stable control: ${selector}`)
      await Bun.sleep(50)
    }
    return point
  } finally {
    await evaluate(
      `(() => {window[${inCode(pointer)}]?.remove();delete window[${inCode(pointer)}]})()`,
    ).catch(() => {})
  }
}
