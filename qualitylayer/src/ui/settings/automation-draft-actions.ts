// What the webhook form's Test, Save and Remove buttons do with its draft.

import { toast } from "sonner"
import type { AutomationDraft, AutomationsApi, AutomationView } from "../api.ts"
import { automationFailure } from "./AutomationFormParts.tsx"

export async function runDraftTest(params: {
  api: AutomationsApi
  kind: "url" | "command"
  target: string
  secret: string | null
  projects: AutomationDraft["projects"]
  setBusy: (b: "test" | "save" | "remove" | null) => void
  setProblem: (p: string | null) => void
  setTested: (t: string | null) => void
}): Promise<void> {
  params.setBusy("test")
  params.setProblem(null)
  params.setTested(null)
  try {
    const hasProjects = params.projects === "all" || params.projects.length > 0
    const sent = await params.api.testDraft({
      kind: params.kind,
      target: params.target,
      ...(params.secret !== null ? { secret: params.secret } : {}),
      ...(hasProjects ? { projects: params.projects } : {}),
    })
    params.setTested(sent.delivered ? `Test sent · ${sent.result}` : `Test failed · ${sent.result}`)
  } catch (cause) {
    params.setProblem(automationFailure(cause, "The test could not be sent. Try again."))
  } finally {
    params.setBusy(null)
  }
}

export async function runDraftSave(params: {
  api: AutomationsApi
  editing: AutomationView | null
  draft: AutomationDraft
  secret: string | null
  setBusy: (b: "test" | "save" | "remove" | null) => void
  setProblem: (p: string | null) => void
  onClose: (saved: boolean) => void
}): Promise<void> {
  params.setBusy("save")
  params.setProblem(null)
  try {
    if (params.editing === null) {
      await params.api.add({
        ...params.draft,
        ...(params.secret !== null ? { secret: params.secret } : {}),
      })
      toast.success("Webhook added")
    } else {
      await params.api.change(params.editing.id, params.draft)
      toast.success("Webhook saved")
    }
    params.onClose(true)
  } catch (cause) {
    params.setProblem(automationFailure(cause, "The webhook was not saved. Try again."))
    params.setBusy(null)
  }
}

export async function runDraftRemove(params: {
  api: AutomationsApi
  editing: AutomationView | null
  setBusy: (b: "test" | "save" | "remove" | null) => void
  setProblem: (p: string | null) => void
  onClose: (saved: boolean) => void
}): Promise<void> {
  if (params.editing === null) return
  params.setBusy("remove")
  try {
    await params.api.remove(params.editing.id)
    toast.success("Webhook removed")
    params.onClose(true)
  } catch (cause) {
    params.setProblem(automationFailure(cause, "The webhook was not removed. Try again."))
    params.setBusy(null)
  }
}
