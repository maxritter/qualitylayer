import { inCode } from "../src/core/text-boundaries.ts"
import { type BrowserError, cancelledInterception, PAGE_WAIT_FACTOR, type Page } from "./chrome.ts"
import type { DevtoolsListener } from "./chrome-devtools.ts"
import { type DevtoolsSend, positionControl, waitForPageExpression } from "./chrome-pointer.ts"

type SessionEventContext = {
  sessionId: string
  send: DevtoolsSend
  requests: string[]
  recordError: (source: string, text: string, url?: string) => void
}

function handleSessionEvent(
  // biome-ignore lint/suspicious/noExplicitAny: DevTools events are untyped JSON
  message: any,
  ctx: SessionEventContext,
): void {
  const { sessionId, send, requests, recordError } = ctx
  if (message.sessionId !== sessionId) return
  if (message.method === "Fetch.requestPaused") {
    const requestId = message.params.requestId
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(
      new URL(String(message.params.request.url)).hostname,
    )
    void send(
      local ? "Fetch.continueRequest" : "Fetch.failRequest",
      local ? { requestId } : { requestId, errorReason: "InternetDisconnected" },
      sessionId,
    ).catch((cause) => {
      if (!cancelledInterception(cause)) recordError("protocol", String(cause))
    })
    return
  }
  if (message.method === "Network.requestWillBeSent") {
    requests.push(String(message.params.request.url))
    return
  }
  if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails
    recordError("exception", String(details?.exception?.description ?? details?.text))
    return
  }
  if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
    const text = message.params.args
      .map((arg: { value?: unknown; description?: string }) =>
        String(arg.value ?? arg.description ?? ""),
      )
      .join(" ")
    recordError("console", text)
    return
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    const entry = message.params.entry
    recordError(String(entry.source), String(entry.text), entry.url)
  }
}

function attachSessionListener(
  options: SessionEventContext & { listeners: DevtoolsListener[] },
): void {
  const { listeners, ...ctx } = options
  listeners.push((message) => handleSessionEvent(message, ctx))
}

const VIRTUAL_KEYS: Record<string, number> = {
  Enter: 13,
  Escape: 27,
  Home: 36,
  End: 35,
  PageUp: 33,
  PageDown: 34,
}

async function activateTarget(
  send: DevtoolsSend,
  targetId: string,
  sessionId: string,
  evaluate: <T>(expression: string) => Promise<T>,
): Promise<void> {
  await send("Target.activateTarget", { targetId })
  await send("Page.bringToFront", {}, sessionId).catch(() => {})
  const until = Date.now() + 10_000
  for (let n = 0; Date.now() < until; n++) {
    if ((await evaluate<string>("document.visibilityState").catch(() => "")) !== "hidden") return
    await Bun.sleep(50)
    if (n % 20 === 19) {
      await send("Target.activateTarget", { targetId })
      await send("Page.bringToFront", {}, sessionId).catch(() => {})
    }
  }
}

export async function openDevtoolsPage(options: {
  url: string
  beforeLoad?: string
  viewport?: { width: number; height: number; mobile?: boolean }
  window?: { width: number; height: number }
  send: DevtoolsSend
  listeners: DevtoolsListener[]
  nextId: () => number
}): Promise<Page> {
  const { url, beforeLoad, send, listeners, nextId } = options
  const { targetId } = await send("Target.createTarget", { url: "about:blank" })
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
  const requests: string[] = []
  const errors: string[] = []
  const errorEvents: BrowserError[] = []
  const recordError = (source: string, text: string, eventUrl?: string) => {
    errors.push(text)
    errorEvents.push({ at: Date.now(), source, text, ...(eventUrl ? { url: eventUrl } : {}) })
  }
  attachSessionListener({ sessionId, send, listeners, requests, recordError })
  await send("Network.enable", {}, sessionId)
  await send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] }, sessionId)
  await send("Runtime.enable", {}, sessionId)
  await send("Log.enable", {}, sessionId)
  await send("Page.enable", {}, sessionId)
  const cpuRate = Number(process.env.QUALITYLAYER_TEST_CPU_RATE ?? "1")
  await send("Emulation.setCPUThrottlingRate", { rate: cpuRate }, sessionId)
  const viewport = options.viewport ?? options.window
  if (viewport !== undefined) {
    await send(
      "Emulation.setDeviceMetricsOverride",
      { ...viewport, deviceScaleFactor: 1, mobile: options.viewport?.mobile === true },
      sessionId,
    )
  }
  if (beforeLoad !== undefined)
    await send("Page.addScriptToEvaluateOnNewDocument", { source: beforeLoad }, sessionId)
  await send("Page.navigate", { url }, sessionId)
  const evaluate = async <T>(expression: string): Promise<T> => {
    const reply = await send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    )
    if (reply.exceptionDetails)
      throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text)
    return reply.result?.value as T
  }
  const activate = () => activateTarget(send, targetId, sessionId, evaluate)
  let afterKey = false
  const waitFor = (expression: string, ms = 30_000 * PAGE_WAIT_FACTOR) =>
    waitForPageExpression({
      expression,
      ms,
      isAfterKey: () => afterKey,
      activate,
      evaluate,
      send,
      sessionId,
      errorEvents,
    })
  const position = (selector: string) => {
    afterKey = false
    return positionControl({
      selector,
      sessionId,
      waitFactor: PAGE_WAIT_FACTOR,
      nextId,
      send,
      evaluate,
      waitFor,
      activate,
    })
  }
  const click = async (selector: string, clickCount = 1) => {
    const point = await position(selector)
    await send(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount },
      sessionId,
    )
    await send(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", ...point, button: "left", buttons: 0, clickCount },
      sessionId,
    )
  }
  const page: Page = {
    evaluate,
    click,
    async hover(selector) {
      await position(selector)
    },
    async press(key, modifiers = 0) {
      await activate()
      afterKey = true
      const virtualKey = VIRTUAL_KEYS[key]
      const native =
        virtualKey === undefined
          ? {}
          : { code: key, windowsVirtualKeyCode: virtualKey, nativeVirtualKeyCode: virtualKey }
      await send(
        "Input.dispatchKeyEvent",
        {
          type: "keyDown",
          key,
          modifiers,
          ...native,
          ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}),
        },
        sessionId,
      )
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers, ...native }, sessionId)
    },
    selectText: (selector: string) => click(selector, 3),
    async reload() {
      const before = await evaluate<number>("performance.timeOrigin")
      await send("Page.reload", {}, sessionId)
      await waitFor(`performance.timeOrigin !== ${before} && document.readyState === 'complete'`)
    },
    async type(selector, text, typeOptions = {}) {
      await click(selector)
      if (typeOptions.replace)
        await evaluate(
          `(() => { const input = document.querySelector(${inCode(selector)}); input.select(); return true })()`,
        )
      await send("Input.insertText", { text }, sessionId)
    },
    async viewport(width, height) {
      await send(
        "Emulation.setDeviceMetricsOverride",
        { width, height, deviceScaleFactor: 1, mobile: false },
        sessionId,
      )
      await evaluate(
        "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
      )
    },
    async screenshot() {
      const shot = await send("Page.captureScreenshot", { format: "png" }, sessionId)
      return Uint8Array.from(Buffer.from(String(shot.data), "base64"))
    },
    requests,
    errors,
    errorEvents,
    waitFor,
  }
  return page
}
