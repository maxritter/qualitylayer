// qualitylayer/factory/protocol/bridge-client.js
// Injected by QualityLayer before a Tier 2 view's markup.
// Exposes the frozen ql:component-v1 window.ql client API.
(() => {
  const TYPE = "ql:component-v1"
  const host = window.parent
  const root = document.documentElement
  const mount = typeof window.__QL_MOUNT__ === "string" ? window.__QL_MOUNT__ : ""
  try {
    delete window.__QL_MOUNT__
  } catch {
    // Ignore non-configurable mount globals.
  }
  const listeners = new Set()
  let state = null
  let seq = -1
  const post = (message) => host.postMessage({ type: TYPE, mount, ...message }, "*")
  const report = (cause) =>
    post({
      kind: "runtime-error",
      message: String((cause && cause.message) || cause || "Unknown error").slice(0, 600),
    })
  const apply = (next) => {
    if (next.theme === "light" || next.theme === "dark") {
      root.dataset.theme = next.theme
      root.classList.toggle("dark", next.theme === "dark")
      root.style.colorScheme = next.theme
    }
    if (typeof next.reducedMotion === "boolean")
      root.dataset.reducedMotion = String(next.reducedMotion)
    if (typeof next.readOnly === "boolean") root.dataset.readOnly = String(next.readOnly)
    for (const [name, value] of Object.entries(next.tokens || {})) {
      if (/^--ql-[a-z0-9-]{1,40}$/.test(name))
        root.style.setProperty(name, String(value).replace(/[<>{};\\]/g, ""))
    }
  }
  addEventListener("message", (event) => {
    const message = event.data
    if (event.source !== host || !message || message.type !== TYPE) return
    if (mount !== "" && message.mount !== mount) return
    if (message.kind !== "init" && (message.kind !== "update" || state === null)) return
    if (typeof message.seq !== "number" || message.seq <= seq) return
    seq = message.seq
    const { type: _type, mount: _mount, kind, seq: _seq, ...next } = message
    state = kind === "init" ? next : { ...state, ...next }
    apply(next)
    for (const listener of listeners) {
      try {
        listener(state, kind)
      } catch (cause) {
        report(cause)
      }
    }
  })
  addEventListener("error", (event) => report(event.message))
  addEventListener("unhandledrejection", (event) => report(event.reason))
  let frame = 0
  new ResizeObserver(() => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() =>
      post({ kind: "resize", height: Math.ceil(root.getBoundingClientRect().height) }),
    )
  }).observe(root)
  window.ql = Object.freeze({
    get state() {
      return state
    },
    onState(listener) {
      listeners.add(listener)
      if (state !== null) listener(state, "init")
      return () => listeners.delete(listener)
    },
    openFile: (path, line) =>
      post({ kind: "intent", intent: "open-file", path, ...(line ? { line } : {}) }),
    openAnchor: (anchor) => post({ kind: "intent", intent: "open-anchor", anchor }),
    selectItem: (itemId) => post({ kind: "intent", intent: "select-item", itemId }),
    feedbackNote: (text, itemId) =>
      post({
        kind: "intent",
        intent: "stage-feedback-note",
        text,
        ...(itemId ? { itemId } : {}),
      }),
  })
  const ready = () => post({ kind: "ready", protocol: 1 })
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", ready, { once: true })
  else ready()
})()
