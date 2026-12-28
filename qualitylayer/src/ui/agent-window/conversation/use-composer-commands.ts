import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import { isNativeAgent } from "../../../core/agents/ids.ts"
import type { CommandCatalog } from "../../../core/conversation/commands/types.ts"
import type { ViewerState } from "../../../core/run/protocol.ts"
import type { RunWindow } from "../../run-context.tsx"
import { type CommandOption, commandOptions, commandQuery } from "./command-options.ts"
import type { MessageDraft } from "./context-draft.ts"
import { useCommandCatalog } from "./useCommandCatalog.ts"

function canShowCommandMenu(options: {
  hasNativeQuestion: boolean
  on: boolean
  active: boolean
  readOnly: boolean
  inputLocked: boolean
  agent: RunWindow["agent"]
  closed: boolean
  confirming: boolean
  text: string
}): boolean {
  if (options.hasNativeQuestion || !options.on || !options.active) return false
  if (options.readOnly || options.inputLocked || options.closed || options.confirming) return false
  return isNativeAgent(options.agent) && commandQuery(options.text, options.agent)
}

function canExecuteCommand(options: {
  action: "compact" | "fresh" | undefined
  command: ((action: "compact" | "fresh") => Promise<boolean>) | undefined
  supportsCommands: readonly ("compact" | "fresh")[] | undefined
  sending: boolean
  busy: boolean
  working: boolean
  readOnly: boolean
  recover: boolean
  viewer: ViewerState | undefined
  locked: boolean
}): options is typeof options & {
  action: "compact" | "fresh"
  command: (action: "compact" | "fresh") => Promise<boolean>
} {
  if (!options.action || !options.command) return false
  const supported = (options.supportsCommands ?? []).includes(options.action)
  const blocked = options.sending || options.busy || options.working || options.readOnly
  const controlOk = options.recover
    ? Boolean(options.viewer?.controller && options.viewer.canTakeControl)
    : !options.locked
  return supported && !blocked && controlOk
}

function buildCommandEntries(
  agent: RunWindow["agent"],
  text: string,
  catalog: CommandCatalog | undefined,
  working: boolean,
  supports: {
    command?: ((action: "compact" | "fresh") => Promise<boolean>) | undefined
    supportsCommands?: readonly ("compact" | "fresh")[] | undefined
  },
): CommandOption[] {
  if (!isNativeAgent(agent)) return []
  const allowed = supports.supportsCommands ?? []
  return commandOptions(agent, text, catalog, !working).map((entry) => {
    const isNativeAction = entry.action === "compact" || entry.action === "fresh"
    const unsupported = !supports.command || !allowed.includes(entry.action as "compact" | "fresh")
    return isNativeAction && unsupported
      ? { ...entry, disabled: "Use Terminal for this session’s native commands." }
      : entry
  })
}

async function runConfirmedCommand(options: {
  action: "compact" | "fresh"
  command: (action: "compact" | "fresh") => Promise<boolean>
  commandSending: { current: boolean }
  setCommandBusy(value: boolean): void
  setCommandNotice(notice: string): void
  confirmCommand(action: "compact" | "fresh" | undefined): void
  setProblem(message: string | undefined): void
  accepted(): void
}): Promise<void> {
  options.commandSending.current = true
  options.setCommandBusy(true)
  try {
    if (!(await options.command(options.action)))
      throw new Error("The agent did not accept this action. Your draft is kept.")
    options.setCommandNotice(
      options.action === "fresh"
        ? "Fresh conversation started. Previous conversation kept."
        : "Compaction requested. Waiting for the agent’s confirmation.",
    )
    options.confirmCommand(undefined)
    options.accepted()
  } catch (cause) {
    options.setProblem(
      cause instanceof Error ? cause.message : "Could not run the action. Your draft is kept.",
    )
  } finally {
    options.commandSending.current = false
    options.setCommandBusy(false)
  }
}

export function handleCommandMenuKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  options: {
    entries: readonly CommandOption[]
    selected: number
    close(): void
    select(updater: (value: number) => number): void
    choose(entry: CommandOption): void
  },
): boolean {
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    options.close()
    return true
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const delta = event.key === "ArrowDown" ? 1 : -1
    const count = Math.max(1, options.entries.length)
    options.select((value) => (value + delta + options.entries.length) % count)
    return true
  }
  const activeEntry = options.entries[options.selected]
  if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && activeEntry) {
    event.preventDefault()
    if (!event.repeat) options.choose(activeEntry)
    return true
  }
  return false
}

export function useComposerCommands(options: {
  run: RunWindow
  on: boolean
  active: boolean
  readOnly: boolean
  busy: boolean
  working: boolean
  locked: boolean
  nativeSending: boolean
  hasNativeQuestion: boolean
  viewer: ViewerState | undefined
  draft: MessageDraft
  compacted?: string | undefined
  loadCommands?: ((refresh?: boolean) => Promise<CommandCatalog>) | undefined
  command?: ((action: "compact" | "fresh") => Promise<boolean>) | undefined
  supportsCommands?: readonly ("compact" | "fresh")[] | undefined
  onChangeDraft(next: MessageDraft): void
  onShowTerminal(): void
  onShowUsage?: (() => void) | undefined
  setProblem(message: string | undefined): void
}) {
  const [commandClosed, closeCommands] = useState(false)
  const [commandSelected, selectCommand] = useState(0)
  const [commandConfirm, confirmCommand] = useState<"compact" | "fresh">()
  const [commandBusy, setCommandBusy] = useState(false)
  const [commandNotice, setCommandNotice] = useState<string>()
  const commandSending = useRef(false)
  const [selectedSkill, selectSkill] = useState<string>()
  // The notice waits for the compaction, and the finished one is a line in the conversation.
  useEffect(() => {
    if (options.compacted) setCommandNotice(undefined)
  }, [options.compacted])
  const inputLocked = options.locked || commandBusy || options.nativeSending
  const menuOpen = canShowCommandMenu({
    hasNativeQuestion: options.hasNativeQuestion,
    on: options.on,
    active: options.active,
    readOnly: options.readOnly,
    inputLocked,
    agent: options.run.agent,
    closed: commandClosed,
    confirming: Boolean(commandConfirm),
    text: options.draft.text,
  })
  const discovered = useCommandCatalog(
    menuOpen,
    `${options.run.id}:${options.run.generation}`,
    options.loadCommands,
  )
  const entries = buildCommandEntries(
    options.run.agent,
    options.draft.text,
    discovered.catalog,
    options.working,
    options,
  )

  const chooseCommand = (entry: CommandOption) => {
    if (entry.disabled || commandSending.current) return
    closeCommands(true)
    if (entry.action === "skill") {
      selectSkill(entry.token)
      options.onChangeDraft({ ...options.draft, text: `${entry.token} ` })
    } else if (entry.action === "terminal") options.onShowTerminal()
    else if (entry.action === "usage") options.onShowUsage?.()
    else confirmCommand(entry.action)
  }

  const executeCommand = async (action = commandConfirm, recover = false) => {
    const check = {
      action,
      command: options.command,
      supportsCommands: options.supportsCommands,
      sending: commandSending.current,
      busy: options.busy,
      working: options.working,
      readOnly: options.readOnly,
      recover,
      viewer: options.viewer,
      locked: options.locked,
    }
    if (!canExecuteCommand(check)) return
    await runConfirmedCommand({
      action: check.action,
      command: check.command,
      commandSending,
      setCommandBusy,
      setCommandNotice,
      confirmCommand,
      setProblem: options.setProblem,
      accepted: () => {
        // The typed command has run; words that are no command stay.
        if (check.action === "compact" && commandQuery(options.draft.text))
          options.onChangeDraft({ ...options.draft, text: "" })
      },
    })
  }

  return {
    inputLocked,
    menuOpen,
    discovered,
    entries,
    commandSelected,
    selectCommand,
    closeCommands,
    commandConfirm,
    confirmCommand,
    commandBusy,
    commandNotice,
    commandSending,
    selectedSkill,
    selectSkill,
    chooseCommand,
    executeCommand,
  }
}
