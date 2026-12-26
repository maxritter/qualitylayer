// Checks and writes a new factory. Every start is validated by the server before anything is written;
// a validation receipt belongs to the exact target and text it checked and clears on any change.
import { useEffect, useMemo, useState } from "react"
import type { FactoryBrowserApi, FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import { blueprintName } from "./FactoryCards.tsx"
import { nameProblem } from "./FactoryCopyDialog.tsx"
import type { DraftReceipt } from "./FactoryStarts.tsx"
import { errorWords } from "./factory-format.ts"
import { sortBuiltins } from "./factory-helpers.ts"
import { isNameTaken, NAME_TAKEN, useTakenNames } from "./factory-target.tsx"
import {
  keepNewFactoryForm,
  type NewFactoryForm,
  resetNewFactoryForm,
  startingForm,
  thinOverlayYaml,
} from "./new-factory-form.ts"

export type NewFactoryProps = {
  api: FactoryBrowserApi
  projects: ReadonlyArray<{ id: string; name: string; checkoutId?: string }>
  builtins: readonly FactoryDiscoveryEntry[]
  initialProjectId?: string
  initialTemplate?: string
  onClose: () => void
  onCreated: (projectId: string, factoryId: string) => void
}

function useForm({ projects, builtins, initialProjectId, initialTemplate }: NewFactoryProps) {
  const [form, setForm] = useState<NewFactoryForm>(() =>
    startingForm(projects[0]?.id ?? "", {
      ...(initialProjectId ? { projectId: initialProjectId } : {}),
      ...(initialTemplate ? { template: initialTemplate } : {}),
    }),
  )
  const [error, setError] = useState<string | null>(null)
  const templates = useMemo(() => sortBuiltins(builtins), [builtins])

  useEffect(() => keepNewFactoryForm(form), [form])

  function update(patch: Partial<NewFactoryForm>) {
    setForm((prev) => ({ ...prev, ...patch }))
    setError(null)
  }

  return {
    form,
    update,
    error,
    setError,
    project: projects.find((p) => p.id === form.projectId),
    templates,
    base: templates.find((t) => blueprintName(t.id) === form.template) ?? templates[0],
  }
}

/** What the form would write, and the key that ties a receipt to exactly this. */
function draftOf(
  form: NewFactoryForm,
  base: FactoryDiscoveryEntry | undefined,
  checkoutId: string,
) {
  const content = form.path === "template" && base ? thinOverlayYaml(form.name, base) : ""
  const target = { projectId: form.projectId, checkoutId }
  return {
    // A receipt is valid only for the exact repository, name, start and text it checked.
    key: `${form.projectId}|${form.name}|${form.path}|${form.template}|${content}`,
    target,
    overlay: {
      ref: { ...target, factoryId: `local/${form.name}` },
      baseTreeDigest: "",
      files: [{ relPath: "factory.yaml", expectedDigest: null, content }],
    },
  }
}

type Draft = ReturnType<typeof draftOf> & {
  base: FactoryDiscoveryEntry
  /** The server found this exact text valid. */
  valid: boolean | undefined
}

/** Writes the factory; `taken` and `unchecked` name why nothing was written. */
async function writeFactory(
  api: FactoryBrowserApi,
  form: NewFactoryForm,
  { target, overlay, base, valid }: Draft,
): Promise<{ factoryId: string } | "taken" | "unchecked"> {
  try {
    if (form.path === "copy")
      return await api.copyOrEjectToProject({ ...target, factoryId: base.id }, form.name, "copy")
    if (!valid) return "unchecked"
    const saved = await api.commitDraft(overlay)
    return "conflict" in saved ? "taken" : { factoryId: form.name }
  } catch (err) {
    if (isNameTaken(err)) return "taken"
    throw err
  }
}

export function useNewFactory(props: NewFactoryProps) {
  const { api, onCreated } = props
  const filled = useForm(props)
  const { form, base, project, setError } = filled
  const [receipt, setReceipt] = useState<DraftReceipt | null>(null)
  const [busy, setBusy] = useState<"validate" | "create" | null>(null)
  const { taken, checking, markTaken } = useTakenNames(api, form.projectId, project?.checkoutId)

  const problem = nameProblem(form.name, taken)
  const draft = draftOf(form, base, project?.checkoutId ?? "")
  const current = receipt?.key === draft.key ? receipt : null

  async function validate() {
    if (!base || problem) return
    setBusy("validate")
    try {
      const { valid, diagnostics } = await api.validateDraft(draft.overlay)
      setReceipt({ key: draft.key, valid, diagnostics })
    } catch (err) {
      setError(errorWords(err, "Validation failed."))
    } finally {
      setBusy(null)
    }
  }

  async function create() {
    if (!base || problem) return
    setBusy("create")
    setError(null)
    try {
      const written = await writeFactory(api, form, { ...draft, base, valid: current?.valid })
      if (written === "taken") {
        markTaken(form.name)
        setError(NAME_TAKEN)
        return
      }
      if (written === "unchecked") return
      resetNewFactoryForm()
      onCreated(form.projectId, written.factoryId)
    } catch (err) {
      setError(errorWords(err, "Could not create the factory."))
    } finally {
      setBusy(null)
    }
  }

  return { ...filled, problem, checking, busy, receipt: current, validate, create }
}
