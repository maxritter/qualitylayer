// The quick message being written: its words, places and files, and sending it.

import { useEffect, useRef, useState } from "react"
import { pickProblem } from "../../core/interaction-docs/attachment-rules.ts"
import { contextualDraft, type MessageDraft } from "../agent-window/conversation/context-draft.ts"
import { type Failed, named } from "./QuickAskParts.tsx"
import { keepDraft, type QuickAskMark, takeDraft } from "./store.ts"

/** Words closed without sending come back with the next mark; a prefill ("Add a state: ") wins. */
function openingDraft(mark: QuickAskMark, failed: Failed | null) {
  if (failed) return { text: failed.text, canvas: failed.canvas, files: failed.files }
  const kept = mark.prefill ? null : takeDraft()
  return {
    text: mark.prefill ?? kept?.text ?? "",
    canvas: mark.canvas,
    files: kept?.files ?? [],
  }
}

/** The files a message carries; a pick that breaks the rules is refused whole, with its reason. */
function useFieldFiles(
  opening: readonly File[],
  setProblem: (problem: string | undefined) => void,
) {
  const [files, setFiles] = useState(opening)
  const [fresh, setFresh] = useState(0)
  const pasted = useRef(0)

  const add = (picked: readonly File[], fromPaste = false) => {
    if (!picked.length) return
    const added = named(picked, fromPaste, pasted.current)
    if (fromPaste) pasted.current += added.filter((file) => file.type.startsWith("image/")).length
    const next = [...files, ...added]
    const why = pickProblem(next, { allowAnyType: true })?.replace("to a comment", "to a message")
    setProblem(why ?? undefined)
    if (why) return
    setFiles(next)
    setFresh(added.length)
  }

  const remove = (index: number) => {
    setFresh(0)
    setFiles((before) => before.filter((_, at) => at !== index))
  }

  return { files, fresh, add, remove }
}

export type ChangeTarget = "page" | "variation"

/** Said with the words, so the agent and the conversation both show what was asked for. */
const AS_VARIATION = "Make this a variation beside the page. Leave the page as it is."

export function useFieldComposer(
  mark: QuickAskMark,
  failed: Failed | null,
  onSend: (draft: MessageDraft) => void,
) {
  const [opening] = useState(() => openingDraft(mark, failed))
  const [text, setText] = useState(opening.text)
  const [canvas, setCanvas] = useState(opening.canvas)
  const [problem, setProblem] = useState<string>()
  const { files, fresh, add, remove } = useFieldFiles(opening.files, setProblem)
  // An untouched prefill keeps nothing; words cleared by hand clear what was kept.
  useEffect(() => {
    if (mark.prefill && text.trim() === mark.prefill.trim() && !files.length) return
    keepDraft(text, files)
  }, [text, files, mark.prefill])
  const [busy, setBusy] = useState(false)
  const [target, setTarget] = useState<ChangeTarget>("page")

  const send = async () => {
    const words = text.trim()
    if (!canSendDraft(text, files.length, mark.prefill) || busy) return
    setBusy(true)
    setProblem(undefined)
    try {
      const context = await mark.context()
      onSend({
        ...contextualDraft({ ...context, ...(mark.canvas ? { canvas } : {}) }),
        text: target === "variation" ? `${words}\n\n${AS_VARIATION}` : words,
        files: [...files],
      })
      if (target === "variation") mark.onVariation?.()
    } catch (cause) {
      setBusy(false)
      setProblem(cause instanceof Error ? cause.message : "The marked place could not be read.")
    }
  }

  return {
    text,
    setText,
    files,
    fresh,
    problem,
    busy,
    add,
    remove,
    send,
    canvas,
    setCanvas,
    target,
    setTarget,
  }
}

/** Words worth sending: more than the prefill alone, or a file. */
export function canSendDraft(text: string, files: number, prefill?: string): boolean {
  const words = text.trim()
  return files > 0 || (words !== "" && words !== (prefill ?? "").trim())
}
