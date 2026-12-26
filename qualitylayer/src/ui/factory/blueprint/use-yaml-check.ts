// The last check and save of the edited factory.yaml, and the files that changed on disk meanwhile.
import { useState } from "react"
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { ApiError } from "../../http.ts"
import { errorWords, plural } from "../factory-format.ts"

export type YamlConflict = { relPath: string; diskDigest: string; diskContent: string }
export type YamlSaveResult =
  | { saved: true }
  | { conflict: true; conflicts: ReadonlyArray<YamlConflict> }
export type YamlValidation = { valid: boolean; diagnostics: readonly FactoryDiagnostic[] }

type Actions = {
  onValidate: () => Promise<YamlValidation>
  onSave: () => Promise<YamlSaveResult>
  onReload: () => Promise<void>
}

const validationWords = ({ valid, diagnostics }: YamlValidation): string =>
  valid
    ? "Valid · this exact text"
    : `Not valid · ${plural(diagnostics.length, "problem")} in this text`

/** The problems a refused save names; null when it failed for another reason. */
function refusedFor(cause: unknown): readonly FactoryDiagnostic[] | null {
  const refused = cause instanceof ApiError && cause.code === "validation_failed"
  return refused && Array.isArray(cause.detail) && cause.detail.length > 0 ? cause.detail : null
}

/** What to say of the last check or save, now that the text may have moved on. */
function currentMessage(message: string | null, checked: string | null, content: string) {
  const stale = checked !== null && checked !== content
  const resultIsCurrent = checked !== null && !stale
  if (message && (resultIsCurrent || !/^(Valid|Not valid)/.test(message))) return message
  return stale ? "Changed since the last check · validate again" : null
}

export function useYamlCheck(content: string, { onValidate, onSave, onReload }: Actions) {
  // The text the last validation checked; a result never outlives an edit (P0-07, P1-21).
  const [checkedText, setCheckedText] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [validating, setValidating] = useState(false)
  const [diagnostics, setDiagnostics] = useState<readonly FactoryDiagnostic[]>([])
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [conflicts, setConflicts] = useState<ReadonlyArray<YamlConflict> | null>(null)

  function checked(text: string, result: YamlValidation) {
    setDiagnostics(result.diagnostics)
    setCheckedText(text)
    setSaveMessage(validationWords(result))
  }

  async function validate() {
    setValidating(true)
    setSaveMessage(null)
    try {
      checked(content, await onValidate())
    } catch (err) {
      setSaveMessage(errorWords(err, "Validation failed."))
    } finally {
      setValidating(false)
    }
  }

  async function save() {
    setSaving(true)
    setSaveMessage(null)
    setConflicts(null)
    try {
      const res = await onSave()
      if ("conflict" in res) {
        setConflicts(res.conflicts)
        setSaveMessage("File changed on disk. Compare below before overwriting.")
      } else setSaveMessage("Saved factory.yaml.")
      setCheckedText(null)
    } catch (err) {
      const diagnostics = refusedFor(err)
      if (diagnostics) checked(content, { valid: false, diagnostics })
      else setSaveMessage(errorWords(err, "Could not save factory.yaml."))
    } finally {
      setSaving(false)
    }
  }

  return {
    validating,
    saving,
    conflicts,
    diagnostics: checkedText === content ? diagnostics : [],
    message: currentMessage(saveMessage, checkedText, content),
    validate,
    save,
    /** The checked text is gone: its result says nothing any more. */
    forget: () => {
      setCheckedText(null)
      setSaveMessage(null)
    },
    reload: async () => {
      setConflicts(null)
      setSaveMessage(null)
      await onReload()
    },
  }
}

export type YamlCheck = ReturnType<typeof useYamlCheck>
