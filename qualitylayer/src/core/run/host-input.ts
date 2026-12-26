import { type Ctx, realCtx } from "../../ctx.ts"
import type { LaunchRecord } from "./contracts.ts"
import { HeldMessages } from "./host-held-messages.ts"
import { isGuardedRunCurrent, writeGuardedBytes } from "./host-input-guard.ts"
import { LIMITS, type ServerFrame } from "./protocol.ts"
import { readRun } from "./registry.ts"
import { inputSteps } from "./send-message.ts"
import type { TerminalPrompt } from "./terminal-menu.ts"

export type GuardedInput = {
  boundary: NonNullable<Extract<ServerFrame, { type: "input" }>["boundary"]>
  inputSequence: number
  reply: (accepted: boolean) => void
}

export type InputPump = {
  readonly allowed: boolean
  readonly queuedBytes: number
  setPty(pty: Bun.Terminal | undefined): void
  setGuarded(next: GuardedInput): void
  finishGuarded(accepted: boolean): void
  /** A whole message waits while a menu is open in the terminal; keys always pass, they work the menu. */
  queue(bytes: Uint8Array): boolean
  /** The agent drew something: the menu a message waits for may be closed. */
  drawn(): void
  disable(): void
  dispose(): void
}

class InputPumpImpl implements InputPump {
  private readonly inputCtx: Ctx
  private inputAllowed = true
  private inputQueue: (Uint8Array | number)[] = []
  private inputBytes = 0
  private inputTimer: ReturnType<typeof setTimeout> | undefined
  private readonly held = new HeldMessages(
    // A permission dialog that follows the menu would take the message's Enter as its answer.
    () => this.inputAllowed && this.prompt() === undefined,
    (message) => this.write(inputSteps(message), message.length),
  )
  private guardedInput: GuardedInput | undefined
  private pumping = false
  private pty: Bun.Terminal | undefined

  constructor(
    private readonly home: string,
    private readonly id: string,
    launch: LaunchRecord,
    private readonly prompt: () => TerminalPrompt | undefined,
  ) {
    this.inputCtx = realCtx({ env: { ...launch.env, QUALITYLAYER_HOME: home }, cwd: launch.cwd })
  }

  get allowed(): boolean {
    return this.inputAllowed
  }

  get queuedBytes(): number {
    return this.inputBytes
  }

  setPty(next: Bun.Terminal | undefined): void {
    this.pty = next
    void this.pump()
  }

  setGuarded(next: GuardedInput): void {
    this.guardedInput = next
  }

  private clearQueue(): void {
    this.inputQueue = []
    this.inputBytes = 0
    if (this.inputTimer) clearTimeout(this.inputTimer)
    this.inputTimer = undefined
  }

  finishGuarded(accepted: boolean): void {
    const pending = this.guardedInput
    this.guardedInput = undefined
    pending?.reply(accepted)
    if (!accepted && pending) this.clearQueue()
  }

  private writeQueued = (bytes: Uint8Array): number => {
    const written = this.pty?.write(bytes) ?? 0
    if (written > 0) {
      this.inputBytes -= written
      if (written >= bytes.length) this.inputQueue.shift()
      else this.inputQueue[0] = bytes.subarray(written)
    }
    return written
  }

  private scheduleRetry(ms: number, shift: boolean): void {
    if (this.inputTimer) return
    this.inputTimer = setTimeout(() => {
      this.inputTimer = undefined
      if (shift) this.inputQueue.shift()
      void this.pump()
    }, ms)
  }

  private async stepItem(bytes: Uint8Array): Promise<"continue" | "break"> {
    const pending = this.guardedInput
    const queue = this.inputQueue
    const written = pending
      ? await writeGuardedBytes({
          home: this.home,
          id: this.id,
          inputCtx: this.inputCtx,
          pending,
          bytes,
          stillCurrent: () =>
            this.guardedInput === pending &&
            isGuardedRunCurrent(readRun(this.home, this.id), pending, this.inputAllowed),
          writeQueued: this.writeQueued,
          onReject: () => {
            if (this.guardedInput === pending) this.finishGuarded(false)
          },
        })
      : this.writeQueued(bytes)
    if (written === undefined || this.inputQueue !== queue || this.guardedInput !== pending)
      return "continue"
    if (written < bytes.length) {
      this.scheduleRetry(10, false)
      return "break"
    }
    return "continue"
  }

  private async pump(): Promise<void> {
    if (this.pumping || !this.pty || !this.inputAllowed) return
    this.pumping = true
    try {
      while (this.inputQueue.length) {
        const bytes = this.inputQueue[0]
        if (typeof bytes === "number") {
          this.scheduleRetry(bytes, true)
          break
        }
        if (!bytes) break
        if ((await this.stepItem(bytes)) === "break") break
      }
      if (!this.inputQueue.length) this.finishGuarded(true)
    } finally {
      this.pumping = false
    }
  }

  queue = (bytes: Uint8Array): boolean => {
    if (bytes.length === 0) return true
    const waiting = this.held.bytes
    if (!this.inputAllowed || waiting + this.inputBytes + bytes.length > LIMITS.inboundBytes)
      return false
    const steps = inputSteps(bytes.slice())
    if (steps.length > 1 && (waiting > 0 || this.prompt() === "menu")) {
      this.held.hold(bytes.slice())
      return true
    }
    this.write(steps, bytes.length)
    return true
  }

  private write(steps: (Uint8Array | number)[], bytes: number): void {
    this.inputQueue.push(...steps)
    this.inputBytes += bytes
    void this.pump()
  }

  drawn = (): void => this.held.drawn()

  disable(): void {
    this.inputAllowed = false
    this.finishGuarded(false)
    this.clearQueue()
  }

  dispose(): void {
    if (this.inputTimer) clearTimeout(this.inputTimer)
    this.inputTimer = undefined
    this.held.dispose()
  }
}

export function createInputPump(
  home: string,
  id: string,
  launch: LaunchRecord,
  prompt: () => TerminalPrompt | undefined,
): InputPump {
  return new InputPumpImpl(home, id, launch, prompt)
}
