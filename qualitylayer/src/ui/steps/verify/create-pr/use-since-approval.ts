import { useState } from "react"
import type { SinceApproval } from "../../../../core/ship/publish-subject.ts"
import type { Api } from "../../../api.ts"

/**
 * Approving what was changed or committed after the approval, exactly as the person saw it: what View
 * the change showed last, else what the sheet names. The server refuses it once anything else is there.
 */
export function useSinceApproval(taskId: string, api: Api | undefined, settled: () => void) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [seen, setSeen] = useState<string | null>(null)
  const forget = () => {
    setSeen(null)
    setError(null)
  }
  const approve = async ({ head, scope }: SinceApproval) => {
    if (!api) return
    setSaving(true)
    forget()
    try {
      await api.approveChange(taskId, seen ?? head, scope)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be approved.")
    }
    setSaving(false)
    settled()
  }
  return { saving, error, approve, shown: setSeen, forget }
}
