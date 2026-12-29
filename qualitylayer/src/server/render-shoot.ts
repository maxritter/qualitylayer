import { pathToFileURL } from "node:url"
import { capturePdf, capturePng, type TargetBox } from "./render-capture.ts"
import type { Send } from "./render-chrome.ts"
import { ChromeGone } from "./render-chrome-client.ts"
import {
  diagnosticsCollector,
  type ShotDiagnostics,
  type ShotSpec,
  type UrlShotSpec,
} from "./render-diagnostics.ts"
import { loopbackUrl } from "./render-locate.ts"
import { type EvalFn, probeAfterPicture } from "./render-probes.ts"
import {
  decodeAssetsScript,
  RENDERED_DOM_SCRIPT,
  readySelectorScript,
  selectStateScript,
  targetBoxScript,
  themeSignalsScript,
  VISIBLE_CONTENT_SCRIPT,
} from "./render-scripts.ts"
import { openStates } from "./render-states.ts"

/** What a picture may not reach: an artifact stands alone, a page of the person's own server loads its files but opens no socket. */
const blockedSchemes = (capture: UrlShotSpec | undefined): string[] =>
  capture ? ["ws", "wss"] : ["http", "https", "ws", "wss"]

async function setupTarget(
  send: Send,
  sessionId: string,
  spec: ShotSpec,
  capture: UrlShotSpec | undefined,
  collectDiagnostics: boolean,
): Promise<void> {
  await send("Page.enable", {}, sessionId)
  if (collectDiagnostics) {
    await send("Runtime.enable", {}, sessionId)
    await send("Log.enable", {}, sessionId)
  }
  await send("Network.enable", {}, sessionId)
  await send(
    "Network.setBlockedURLs",
    { urls: blockedSchemes(capture).map((scheme) => `${scheme}://*`) },
    sessionId,
  )
  await send(
    "Emulation.setDeviceMetricsOverride",
    { width: spec.width, height: spec.height ?? 900, deviceScaleFactor: 1, mobile: false },
    sessionId,
  )
  await send(
    "Emulation.setEmulatedMedia",
    { features: [{ name: "prefers-color-scheme", value: spec.theme }] },
    sessionId,
  )
  // An artifact is drawn as the App frames it: the theme is also a signal on the page, not only a media query.
  if (!capture) {
    await send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: themeSignalsScript(spec.theme) },
      sessionId,
    )
  }
}

function sameLocationExpression(url: string, capture: UrlShotSpec | undefined): string {
  return capture
    ? `location.origin === ${JSON.stringify(loopbackUrl(url).origin)}`
    : `location.href.split("#")[0] === ${JSON.stringify(url)}`
}

async function waitForPageReady(
  evaluate: EvalFn,
  url: string,
  capture: UrlShotSpec | undefined,
  deadline: number,
): Promise<void> {
  const sameLocation = sameLocationExpression(url, capture)
  // With clicks, `--wait-for` names what they open, so it is waited for after them.
  const waitFor = capture?.clicks?.length ? "" : (capture?.waitFor ?? "")
  const readyCheck = readySelectorScript(waitFor)
  for (; Date.now() < deadline; await Bun.sleep(40)) {
    const state = await evaluate<string>(
      `${sameLocation} ? document.readyState : "navigating"`,
    ).catch((cause: unknown) => {
      if (cause instanceof ChromeGone) throw cause
      return "navigating"
    })
    if (state === "complete" && (await evaluate<boolean>(readyCheck))) return
  }
  throw new Error(
    capture
      ? `Page unavailable: ${waitFor ? `selector ${waitFor} unavailable` : "loading timed out or navigated away"}`
      : "The artifact navigated away or did not finish loading",
  )
}

async function resolveCaptureBox(
  evaluate: EvalFn,
  spec: ShotSpec,
  capture: UrlShotSpec | undefined,
  deadline: number,
): Promise<TargetBox> {
  const boxExpression = targetBoxScript(spec.width, spec.section ?? "", capture?.crop ?? "")
  const initial = await evaluate<TargetBox | "hidden" | "ambiguous" | null>(boxExpression)
  if (initial === "ambiguous")
    throw new Error("More than one section matches. Choose a unique section ID.")
  if (initial === "hidden")
    throw new Error(`the artifact's part "${spec.section}" is hidden and could not be shown`)
  if (initial === null) {
    throw new Error(
      capture
        ? `crop selector ${capture.crop} unavailable`
        : `the artifact has no part "${spec.section}"`,
    )
  }
  const assets = await evaluate<boolean>(
    decodeAssetsScript(
      spec.section ?? "",
      Math.max(1, deadline - Date.now()),
      capture === undefined,
    ),
  )
  if (!assets) {
    throw new Error(
      "A visible artifact image could not be decoded before the picture; no capture was recorded",
    )
  }
  const box = await evaluate<TargetBox | "hidden" | "ambiguous" | null>(boxExpression)
  if (box === null || box === "hidden" || box === "ambiguous")
    throw new Error("The selected artifact part changed before its picture")
  if ((spec.section || capture?.crop) && (box.x < -0.5 || box.y < -0.5)) {
    throw new Error(
      "The selected part begins outside the page; use a wider viewport or fix its position instead of recording a clipped picture",
    )
  }
  return box
}

async function navigateAndLoad(
  send: Send,
  sessionId: string,
  page: string,
  spec: ShotSpec,
  capture?: UrlShotSpec,
): Promise<{ url: string; deadline: number; evaluate: EvalFn }> {
  const documentUrl = pathToFileURL(page)
  if (spec.query !== undefined) documentUrl.search = spec.query
  const url = capture ? page : documentUrl.href
  if (capture) send.allowOrigin(sessionId, loopbackUrl(url).origin)
  else send.allowDocument(sessionId, url)
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId)
  const navigation = await send("Page.navigate", { url }, sessionId)
  if (navigation.errorText) throw new Error(`Page unavailable: ${navigation.errorText}`)
  const evaluate: EvalFn = async <T>(expression: string): Promise<T> =>
    (
      (await send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      )) as { result?: { value?: T } }
    ).result?.value as T
  const deadline = Date.now() + (capture?.timeoutMs ?? 15_000)
  await waitForPageReady(evaluate, url, capture, deadline)
  // Fonts and a first frame of whatever the page draws with its own script.
  await evaluate(
    `Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, ${Math.max(1, Math.min(1500, deadline - Date.now()))}))])`,
  )
  await openStates(evaluate, capture, deadline)
  return { url, deadline, evaluate }
}

/** An artifact shows one declared state at a time, as in the viewer. A printed document already holds
 * the states its pages chose, each its own, so it only follows an explicit one. */
async function showOneState(evaluate: EvalFn, spec: ShotSpec): Promise<void> {
  if (spec.format === "pdf" && !spec.state) return
  if (!(await evaluate<boolean>(selectStateScript(spec.state, spec.section))))
    throw new Error(
      "This design state is no longer available. Reopen the design and select a state.",
    )
}

/** What the page shows, for whoever asked for it. True when that is enough and no picture is due. */
async function readShown(evaluate: EvalFn, spec: ShotSpec): Promise<boolean> {
  if (spec.requireVisibleContent && !(await evaluate<boolean>(VISIBLE_CONTENT_SCRIPT)))
    throw new Error("The artifact did not render visible content. Nothing new was shared.")
  if (!spec.onRendered && !spec.textEnough) return false
  const shown = await evaluate<string>(RENDERED_DOM_SCRIPT)
  spec.onRendered?.(shown)
  return spec.textEnough?.(shown) === true
}

export async function shootOne(
  send: Send,
  page: string,
  spec: ShotSpec,
  capture?: UrlShotSpec,
): Promise<Uint8Array> {
  const { targetId } = (await send("Target.createTarget", { url: "about:blank" })) as {
    targetId: string
  }
  const { sessionId } = (await send("Target.attachToTarget", { targetId, flatten: true })) as {
    sessionId: string
  }
  const collector = spec.onDiagnostics ? diagnosticsCollector() : null
  let clipped: ShotDiagnostics["clipped"]
  const stopListening = collector ? send.onEvent(sessionId, collector.handle) : null
  try {
    await setupTarget(send, sessionId, spec, capture, collector !== null)
    const { url, deadline, evaluate } = await navigateAndLoad(send, sessionId, page, spec, capture)
    const stillHere = () => evaluate<boolean>(sameLocationExpression(url, capture))
    if (!(await stillHere())) throw new Error("The artifact navigated away before its picture")
    if (!capture) await showOneState(evaluate, spec)
    const box = await resolveCaptureBox(evaluate, spec, capture, deadline)
    if (await readShown(evaluate, spec)) return new Uint8Array()
    if (spec.format === "pdf") return await capturePdf(send, sessionId, evaluate, spec.imagePages)
    const captured = await capturePng(send, sessionId, spec, box)
    clipped = captured.clipped
    if (collector && !(await probeAfterPicture(evaluate, spec, collector))) return captured.png
    if (!(await stillHere())) throw new Error("The artifact navigated away during its picture")
    return captured.png
  } finally {
    stopListening?.()
    try {
      if (collector)
        spec.onDiagnostics?.({ ...collector.result(), ...(clipped ? { clipped } : {}) })
    } catch {}
    await send("Target.closeTarget", { targetId }).catch(() => {})
  }
}
