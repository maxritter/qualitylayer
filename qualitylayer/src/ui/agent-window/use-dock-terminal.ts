import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import type { HostFrame, ViewerState } from "../../core/run/protocol.ts"
import { holdsAntigravityStartup } from "../../core/run/startup-prompt.ts"
import { prepareCanvasMessage } from "../quick-ask/canvas-message.ts"
import { runAskKey } from "../quick-ask/deliver.ts"
import type { ScopedTerminalReceipt } from "../quick-ask/TerminalReceipt.tsx"
import { useQuickAskTerminal } from "../quick-ask/terminal.ts"
import type { RunAdapter, RunWindow } from "../run-context.tsx"
import { typedMessage } from "./conversation/model.ts"
import { createPulse } from "./conversation/useConversation.ts"
import { terminalTheme } from "./dock-helpers.ts"
import type { useTerminalLayout } from "./layout.tsx"
import { imagePaste, imagePasteSettles } from "./terminal-images.ts"
import {
  usePlainShellFocus,
  useStartupTerminalSwitch,
  useTerminalBackquote,
  useThemeObserver,
  useWorkflowControllerReport,
} from "./use-dock-effects.ts"
import type {
  PresentationState,
  ReconnectInfo,
  RendererState,
  TerminalControlSender,
  TerminalView,
} from "./view.ts"

export { usePlainShellFocus, useStartupTerminalSwitch, useWorkflowControllerReport }

function createAttachFilesBridge(options: {
  attachedRun: RunWindow
  attachFiles: RunAdapter["attachFiles"]
  currentRun: RefObject<RunWindow>
  isRetired: () => boolean
}) {
  const { attachedRun, attachFiles, currentRun, isRetired } = options
  const isShell = attachedRun.purpose.kind === "terminal" && attachedRun.purpose.shell
  if (attachedRun.agent === "other" || isShell || !attachFiles) return undefined
  return (draft: string, files: readonly File[]) => {
    const stale =
      isRetired() ||
      currentRun.current.id !== attachedRun.id ||
      currentRun.current.generation !== attachedRun.generation
    if (stale) return Promise.reject(new Error("This agent window is no longer current."))
    return attachFiles(attachedRun, draft, files)
  }
}

type AttachNodeOptions = {
  node: HTMLElement
  attachedRun: RunWindow
  currentRun: RefObject<RunWindow>
  adapter: RunAdapter
  attachmentKey: string
  initialWatching: boolean
  initialPhone: boolean
  terminal: RefObject<TerminalView | undefined>
  attachmentControl: RefObject<TerminalControlSender | undefined>
  onEvent(frame: HostFrame): void
  onViewer(state: ViewerState): void
  onRenderer(state: RendererState): void
  onPresentation(state: PresentationState): void
  onReconnectState(state: ReconnectInfo): void
  onError(message: string): void
  onClearAttention(): void
}

function buildAttachOptions(
  options: AttachNodeOptions,
  state: { isRetired: () => boolean; markPresentation: () => void },
) {
  const { node, attachedRun, currentRun, adapter } = options
  return {
    url: `/api/agent-runs/${encodeURIComponent(attachedRun.id)}/attach`,
    generation: attachedRun.generation,
    watching: options.initialWatching,
    phone: options.initialPhone,
    resume: attachedRun.resumeLine,
    theme: terminalTheme(node),
    attachFiles: createAttachFilesBridge({
      attachedRun,
      attachFiles: adapter.attachFiles,
      currentRun,
      isRetired: state.isRetired,
    }),
    onEvent: (frame: HostFrame) => {
      if (!state.isRetired()) options.onEvent(frame)
    },
    onViewer: (viewer: ViewerState) => {
      if (!state.isRetired()) options.onViewer(viewer)
    },
    onControl: (sender: TerminalControlSender | undefined) => {
      if (!state.isRetired()) options.attachmentControl.current = sender
    },
    onRenderer: (renderer: RendererState) => {
      if (!state.isRetired()) options.onRenderer(renderer)
    },
    onPresentation: (presentation: PresentationState) => {
      state.markPresentation()
      if (!state.isRetired()) options.onPresentation(presentation)
    },
    onReconnectState: (reconnect: ReconnectInfo) => {
      if (!state.isRetired()) options.onReconnectState(reconnect)
    },
  }
}

function attachTerminalToNode(options: AttachNodeOptions): () => void {
  let retired = false
  let reportsPresentation = false
  options.onPresentation("loading")
  options.node.dataset.attachment = options.attachmentKey
  const view = options.adapter.attach(
    options.attachedRun,
    buildAttachOptions(options, {
      isRetired: () => retired,
      markPresentation: () => {
        reportsPresentation = true
      },
    }),
  )
  options.terminal.current = view
  void view.mount(options.node).then(
    () => {
      if (!retired && !reportsPresentation) options.onPresentation("ready")
    },
    (cause) => {
      if (!retired)
        options.onError(
          cause instanceof Error ? cause.message : "The agent's window could not connect.",
        )
    },
  )
  const unsubscribe = view.onInput(() => {
    if (options.attachedRun.agent === "other") options.onClearAttention()
  })
  return () => {
    retired = true
    options.attachmentControl.current = undefined
    unsubscribe()
    view.dispose()
    options.terminal.current = undefined
  }
}

function handleTerminalHostFrame(
  frame: HostFrame,
  setters: {
    notifyOutput(): void
    setAttention(next: NonNullable<RunWindow["attention"]>): void
    setTruncated(next: boolean): void
    setPresentation(next: PresentationState): void
    setStatus(next: RunWindow["status"]): void
    onError(message: string): void
  },
) {
  if (frame.type === "output") setters.notifyOutput()
  else if (frame.type === "attention") setters.setAttention(frame.kind)
  else if (frame.type === "replay-begin") {
    setters.setTruncated(frame.truncated)
    setters.setPresentation("restoring")
  } else if (frame.type === "status") setters.setStatus(frame.status)
  else if (frame.type === "error") setters.onError(frame.message)
  else if (frame.type === "exit") setters.setStatus("stopped")
}

function useTerminalQuickAskBridge(options: {
  run: RunWindow
  currentRun: RefObject<RunWindow>
  adapter: RunAdapter
  terminal: RefObject<TerminalView | undefined>
  enabled: boolean
  type(text: string): boolean
  setTerminalReceipt(next: ScopedTerminalReceipt): void
}) {
  const { run, currentRun, adapter, terminal, enabled, type, setTerminalReceipt } = options
  useQuickAskTerminal(
    runAskKey(run),
    enabled,
    {
      menu: () => currentRun.current.terminalPrompt !== undefined,
      attach: (draft, files) =>
        adapter.attachFiles?.(currentRun.current, draft, files) ?? Promise.resolve([]),
      paste: async (paths) =>
        currentRun.current.generation === run.generation &&
        (imagePasteSettles(run.agent)
          ? ((await terminal.current?.pasteImages?.(paths)) ?? false)
          : (terminal.current?.sendInput?.(paths.map(imagePaste).join("")) ?? false)),
      prepareCanvas: (request, words) => prepareCanvasMessage(request, words, run),
      type: (text) => currentRun.current.generation === run.generation && type(text),
    },
    (receipt) => {
      if (currentRun.current.id === run.id && currentRun.current.generation === run.generation)
        setTerminalReceipt({ ...receipt, run: run.id, generation: run.generation })
    },
  )
}

export function useDockTerminal(options: {
  run: RunWindow
  currentRun: RefObject<RunWindow>
  adapter: RunAdapter
  root: RefObject<HTMLElement | null>
  layout: ReturnType<typeof useTerminalLayout>
  visible: boolean
  shown: boolean
  readOnly: boolean
  plainShell: boolean
  conversationShown: boolean
  phone: boolean
  connection: number
  onError(message: string | undefined): void
}) {
  const { run, currentRun, adapter, root, layout, visible, shown, readOnly, plainShell } = options
  const { conversationShown, phone, connection, onError } = options
  const terminal = useRef<TerminalView | undefined>(undefined)
  const attachmentControl = useRef<TerminalControlSender | undefined>(undefined)
  const [viewer, setViewer] = useState<ViewerState | undefined>(run.viewer)
  const [status, setStatus] = useState(run.status)
  const [attention, setAttention] = useState(run.attention ?? "clear")
  const [truncated, setTruncated] = useState(run.truncated ?? false)
  const [renderer, setRenderer] = useState<RendererState>()
  const [presentation, setPresentation] = useState<PresentationState>("loading")
  const [reconnectState, setReconnectState] = useState<ReconnectInfo>()
  const [terminalReceipt, setTerminalReceipt] = useState<ScopedTerminalReceipt>()
  const initialWatching = useRef(readOnly || run.viewer?.canType === false)
  const initialPhone = useRef(phone)
  const attachmentKey = `${run.id}:${run.generation}:${connection}`
  const attachable =
    run.status !== "validated" && (run.status !== "starting" || run.startPhase === "ready")

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new generation must reset same-status viewer state
  useEffect(() => {
    setStatus(run.status)
    if (run.viewer) setViewer(run.viewer)
  }, [run.status, run.viewer, run.generation])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attachment clears its predecessor's transport error
  useEffect(() => {
    onError(run.error)
    setReconnectState(undefined)
  }, [run.error, attachmentKey])
  useEffect(() => {
    setAttention(run.attention ?? "clear")
  }, [run.attention])

  const [output] = useState(createPulse)
  const onEvent = useCallback(
    (frame: HostFrame) =>
      handleTerminalHostFrame(frame, {
        notifyOutput: () => output.notify(),
        setAttention,
        setTruncated,
        setPresentation,
        setStatus,
        onError,
      }),
    [output, onError],
  )
  const onViewer = useCallback(
    (state: ViewerState) => {
      if (state.generation === run.generation) setViewer(state)
    },
    [run.generation],
  )
  const onClearAttention = useCallback(() => setAttention("clear"), [])
  const handleReconnectState = useCallback(
    (next: ReconnectInfo) => {
      setReconnectState(next)
      if (next.status === "live") onError(undefined)
    },
    [onError],
  )

  useEffect(() => {
    const node = root.current
    if (!node || !attachable) return
    return attachTerminalToNode({
      node,
      attachedRun: currentRun.current,
      currentRun,
      adapter,
      attachmentKey,
      initialWatching: initialWatching.current,
      initialPhone: initialPhone.current,
      terminal,
      attachmentControl,
      onEvent,
      onViewer,
      onRenderer: setRenderer,
      onPresentation: setPresentation,
      onReconnectState: handleReconnectState,
      onError,
      onClearAttention,
    })
  }, [
    adapter,
    attachmentKey,
    attachable,
    onEvent,
    onViewer,
    root,
    currentRun,
    onError,
    onClearAttention,
    handleReconnectState,
  ])

  // biome-ignore lint/correctness/useExhaustiveDependencies: each new attachment must inherit the current phone layout even when that layout did not change
  useEffect(() => {
    terminal.current?.setPhone?.(phone)
  }, [phone, attachmentKey])
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new attachment starts visible and must hear the current state
  useEffect(() => {
    terminal.current?.setVisible?.(shown && !conversationShown)
  }, [shown, conversationShown, attachmentKey])

  const type = (text: string) =>
    !holdsAntigravityStartup(currentRun.current.agent, currentRun.current.startupPrompt) &&
    (terminal.current?.sendInput?.(typedMessage(text)) ?? false)

  useTerminalQuickAskBridge({
    run,
    currentRun,
    adapter,
    terminal,
    enabled: visible && !readOnly && !plainShell && !conversationShown,
    type,
    setTerminalReceipt,
  })
  useThemeObserver(root, terminal)
  useTerminalBackquote(visible, layout)

  return {
    terminal,
    attachmentControl,
    viewer,
    status,
    attention,
    truncated,
    renderer,
    presentation,
    reconnectState,
    terminalReceipt,
    output,
    type,
  }
}
