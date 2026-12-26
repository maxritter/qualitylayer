import { pickProblem } from "../../core/interaction-docs/attachment-rules.ts"
import { commandEnd, controlEnd, shortEnd, withoutSequences } from "../terminal-escapes.ts"

export type TerminalImageUpload = (
  draft: string,
  files: readonly File[],
) => Promise<readonly { path: string }[]>

/**
 * Agents whose composer attaches a pasted image path asynchronously, drawing its own [Image #N]
 * mark (numbered across the session) once the file is read: words and Enter must wait for that mark
 * (reproduced with Claude Code 2.1.318). Other agents take the paste with the words as before.
 */
export const imagePasteSettles = (agent: string): boolean => agent === "claude-code"

/** Native composers recognize these image filenames; other files travel as ordinary paths. */
export const nativeImageAttachment = (file: { type: string; path: string }): boolean =>
  file.type.startsWith("image/") && /\.(?:png|jpe?g|gif|webp)$/i.test(file.path)

/** One image path as its own bracketed paste, so the native composer recognizes it as an image. */
export const imagePaste = (path: string): string => `\x1b[200~ ${JSON.stringify(path)} \x1b[201~`

/**
 * The attachment mark ([Image #2]) the agent's output since an image paste shows for that image:
 * one not already drawn for an earlier image of this message. Native composers read a pasted
 * image asynchronously, so an Enter sent before the mark submits the words without the image.
 * A path echoed as text is no proof: a composer can show it before it attaches the file.
 */
export function imageEchoed(output: string, drawn: ReadonlySet<string>): string | undefined {
  // Escape sequences (colors, cursor moves, titles) can sit around and inside the drawn mark.
  const plain = withoutSequences(output, [controlEnd, commandEnd, shortEnd])
  return plain.match(/\[Image ?#?\d+\]/g)?.find((found) => !drawn.has(found))
}

type Batch = {
  id: string
  files: readonly File[]
  paths?: readonly { path: string }[]
  inserted: number
}

/** Files use the same guarded upload as Conversation; terminal input never submits them. */
export class TerminalImages {
  private batch: Batch | undefined
  private pending = false
  private disposed = false
  private status: HTMLElement | undefined
  constructor(
    private root: HTMLElement,
    private upload: TerminalImageUpload,
    private canType: () => boolean,
    private send: (text: string) => boolean,
    private focus: () => void,
  ) {
    root.addEventListener("paste", this.paste, true)
    root.addEventListener("dragover", this.drag)
    root.addEventListener("drop", this.drop)
  }
  private paste = (event: ClipboardEvent) => {
    if (!event.clipboardData?.files.length) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.add(Array.from(event.clipboardData.files))
  }
  private drag = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
  }
  private drop = (event: DragEvent) => {
    if (!event.dataTransfer?.files.length) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.add(Array.from(event.dataTransfer.files))
  }
  add(files: readonly File[]) {
    if (this.disposed || !files.length) return
    if (this.batch) {
      this.notice("Finish adding the current files or dismiss them before adding more.", true)
      return
    }
    const problem = pickProblem(files, { allowAnyType: true })?.replace("to a comment", "at a time")
    if (problem) {
      this.notice(problem, true)
      return
    }
    if (!this.canType()) {
      this.notice("Take control of this agent before attaching files.", true)
      return
    }
    this.batch = { id: crypto.randomUUID(), files: [...files], inserted: 0 }
    void this.deliver()
  }
  private async deliver() {
    const batch = this.batch
    if (!batch || this.pending || this.disposed) return
    if (!this.canType()) {
      this.notice("Take control of this agent before attaching files. Your files are kept.", true)
      return
    }
    this.pending = true
    this.notice(
      `Adding ${batch.files[0]?.name}${batch.files.length > 1 ? ` and ${batch.files.length - 1} more` : ""}…`,
    )
    try {
      batch.paths ??= await this.upload(batch.id, batch.files)
      if (this.disposed) return
      if (
        batch.paths.length !== batch.files.length ||
        batch.paths.some((file) => typeof file.path !== "string" || !file.path)
      ) {
        batch.paths = undefined
        throw new Error("The upload did not return every file.")
      }
      // Native composers recognize one image path per paste event and draw their own attachment.
      for (const file of batch.paths.slice(batch.inserted)) {
        if (!this.canType() || !this.send(imagePaste(file.path)))
          throw new Error("The files could not be inserted into this agent's input.")
        batch.inserted++
      }
      this.batch = undefined
      this.status?.remove()
      this.status = undefined
      this.focus()
    } catch (cause) {
      this.pending = false
      if (!this.disposed)
        this.notice(
          `${cause instanceof Error ? cause.message : "Could not attach these files."} Your files are kept.`,
          true,
        )
    } finally {
      this.pending = false
    }
  }
  private notice(message: string, failed = false) {
    this.status?.remove()
    const status = document.createElement("div")
    status.className = "q-run-image-status"
    status.setAttribute("role", failed ? "alert" : "status")
    const text = document.createElement("p")
    text.textContent = message
    status.append(text)
    if (failed) {
      if (this.batch && !this.pending) this.button(status, "Try again", () => void this.deliver())
      if (!this.pending)
        this.button(status, "Dismiss", () => {
          this.batch = undefined
          this.status?.remove()
          this.status = undefined
          this.focus()
        })
    }
    this.root.parentElement?.insertBefore(status, this.root)
    this.status = status
  }
  private button(status: HTMLElement, label: string, action: () => void) {
    const button = document.createElement("button")
    button.type = "button"
    button.className = "q-btn sm"
    button.textContent = label
    button.addEventListener("click", action)
    status.append(button)
  }
  dispose() {
    this.disposed = true
    this.batch = undefined
    this.status?.remove()
    this.root.removeEventListener("paste", this.paste, true)
    this.root.removeEventListener("dragover", this.drag)
    this.root.removeEventListener("drop", this.drop)
  }
}
