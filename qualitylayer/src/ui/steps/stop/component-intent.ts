// What a factory's own panel may ask for from the plain document: open a file of the checkout, jump to
// a section, or put words in front of the agent. The words open the quick field, so the person sends
// them; nothing here answers or decides for them.

import { toast } from "sonner"
import { headingSlug } from "../../../core/docs/anchor.ts"
import type { ComponentIntent } from "../../../factory-contracts.ts"
import type { Api } from "../../api.ts"
import { jumpTo } from "../../step-page/jump.ts"
import type { StepLive } from "../../step-page/live.ts"
import { sectionId } from "../../step-page/sections.ts"
import { PROOF_ID } from "./ProofRows.tsx"

async function openFile(api: Pick<Api, "openFile">, taskId: string, path: string) {
  try {
    await api.openFile(taskId, path, "open")
    toast.success(`Opened ${path.split("/").pop() ?? path}`)
  } catch (cause) {
    toast.error(cause instanceof Error ? cause.message : String(cause))
  }
}

/** The section an anchor names: a panel, the proof rows that stand for Done means, or a heading. */
function sectionAt(anchor: string, panel: Element): string | HTMLElement {
  const id = sectionId("", anchor)
  if (document.getElementById(id) !== null) return id
  if (anchor === "done-means") return PROOF_ID
  const headings = panel.closest(".stop-document")?.querySelectorAll<HTMLElement>("h1,h2,h3,h4")
  return [...(headings ?? [])].find((each) => headingSlug(each.textContent ?? "") === anchor) ?? id
}

export type ComponentHost = {
  taskId: string
  api: Pick<Api, "openFile"> | undefined
  live: Pick<StepLive, "mark" | "markSource"> | undefined
}

export function followIntent(
  { taskId, api, live }: ComponentHost,
  intent: ComponentIntent,
  at: { panel: Element; title: string },
): void {
  if (intent.intent === "open-file") {
    if (api !== undefined) void openFile(api, taskId, intent.path)
  } else if (intent.intent === "open-anchor") jumpTo(sectionAt(intent.anchor, at.panel))
  else if (intent.intent === "stage-feedback-note") {
    const { x, y, width, height } = at.panel.getBoundingClientRect()
    live?.mark?.({
      passage: { quote: intent.text, before: "", after: "", section: headingSlug(at.title) },
      boxes: [{ x, y, width, height }],
      source: live.markSource ?? "",
    })
  }
}
