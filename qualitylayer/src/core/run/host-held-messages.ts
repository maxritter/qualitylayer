/** A menu redraws in pieces: its screen is read once it has settled. */
const MENU_SETTLE_MS = 300

/** The whole messages that wait while a menu is open in the agent's terminal, sent once it closed. */
export class HeldMessages {
  private messages: Uint8Array[] = []
  private menuTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    /** Whether a message typed now reaches the agent's own prompt. */
    private readonly promptFree: () => boolean,
    private readonly send: (message: Uint8Array) => void,
  ) {}

  get bytes(): number {
    return this.messages.reduce((sum, held) => sum + held.length, 0)
  }

  hold(message: Uint8Array): void {
    this.messages.push(message)
    this.drawn()
  }

  /** The agent drew something: the menu the messages wait for may be closed. */
  drawn(): void {
    if (this.messages.length === 0 || this.menuTimer) return
    this.menuTimer = setTimeout(() => {
      this.menuTimer = undefined
      if (!this.promptFree()) return
      for (const message of this.messages.splice(0)) this.send(message)
    }, MENU_SETTLE_MS)
  }

  dispose(): void {
    if (this.menuTimer) clearTimeout(this.menuTimer)
    this.menuTimer = undefined
  }
}
