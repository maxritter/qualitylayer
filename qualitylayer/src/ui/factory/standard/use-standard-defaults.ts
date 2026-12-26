// Standard's defaults as the server holds them, for the person or for one repository, and the writes
// that change them. Every click saves at once; a refused save rolls the control back to the last
// saved value and says why beside the row.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import type {
  StandardDefaultsApi,
  StandardDefaultsState,
  StandardDefaultsTarget,
} from "../../api-factories.ts"
import { ApiError } from "../../http.ts"
import { errorWords } from "../factory-format.ts"
import { changedKeys, type ParamValue, paramValues } from "../standard-config.ts"

export type Patch = Record<string, ParamValue>
export type RowError = { message: string; conflict: boolean; patch: Patch }

/** The key a reset or an override change reports under, beside the rows' own IDs. */
export const RESET = "__reset__"

const PERSONAL: StandardDefaultsTarget = { scope: "personal" }

function failure(err: unknown): { message: string; conflict: boolean } {
  if (err instanceof ApiError && err.status === 409)
    return { message: "Changed elsewhere since this page loaded.", conflict: true }
  if (err instanceof ApiError && err.status === 403)
    return { message: "Open the App to change Standard defaults.", conflict: false }
  return { message: errorWords(err, "Could not save."), conflict: false }
}

function without<Value>(record: Record<string, Value>, keys: readonly string[]) {
  const next = { ...record }
  for (const key of keys) delete next[key]
  return next
}

type Project = { id: string; checkoutId?: string } | null

function useProjectTarget(project: Project): StandardDefaultsTarget | null {
  const projectId = project?.id ?? ""
  const checkoutId = project?.checkoutId ?? ""
  return useMemo(
    () =>
      projectId ? { scope: "project", projectId, ...(checkoutId ? { checkoutId } : {}) } : null,
    [projectId, checkoutId],
  )
}

type OnSpecChange = ((spec: FactorySpec) => void) | undefined

/** What the server answered last, read again whenever another repository is picked. */
function useServerDefaults(
  api: StandardDefaultsApi | null,
  projectTarget: StandardDefaultsTarget | null,
  onSpecChange: OnSpecChange,
) {
  const [state, setState] = useState<StandardDefaultsState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [override, setOverride] = useState(false)
  const reqRef = useRef(0)
  const onSpecChangeRef = useRef(onSpecChange)
  onSpecChangeRef.current = onSpecChange

  const take = useCallback((next: StandardDefaultsState) => {
    setState(next)
    onSpecChangeRef.current?.(next.spec)
  }, [])

  const load = useCallback(async () => {
    if (!api) return null
    const reqId = ++reqRef.current
    try {
      const next = await api.read(projectTarget ?? PERSONAL)
      if (reqId !== reqRef.current) return null
      take(next)
      setLoadError(null)
      setOverride(next.scope === "project" && Object.keys(next.project).length > 0)
      return next
    } catch (err) {
      if (reqId === reqRef.current)
        setLoadError(errorWords(err, "Could not read Standard defaults."))
      return null
    }
  }, [api, projectTarget, take])

  return { state, take, loadError, load, override, setOverride }
}

type Server = ReturnType<typeof useServerDefaults> & {
  api: StandardDefaultsApi | null
  projectTarget: StandardDefaultsTarget | null
}

/** The values on their way to the server, and what became of each row's last one. */
function useRowSaves({ api, state, take, load, override, projectTarget }: Server) {
  const [pending, setPending] = useState<Patch>({})
  const [rowErrors, setRowErrors] = useState<Record<string, RowError>>({})
  const [savedAt, setSavedAt] = useState<string | null>(null)

  useEffect(() => {
    setPending({})
    setRowErrors({})
    setSavedAt(null)
    void load()
  }, [load])

  async function save(rowId: string, patch: Patch, revision?: string) {
    if (!api || !state) return
    const target = override && projectTarget ? projectTarget : PERSONAL
    setPending((prev) => ({ ...prev, ...patch }))
    setRowErrors((prev) => without(prev, [rowId]))
    setSavedAt(null)
    try {
      take(await api.write(target, patch, revision ?? state.revision))
      setSavedAt(rowId)
    } catch (err) {
      setRowErrors((prev) => ({ ...prev, [rowId]: { ...failure(err), patch } }))
    } finally {
      // Never keep a refused choice looking selected: the confirmed value shows again.
      setPending((prev) => without(prev, Object.keys(patch)))
    }
  }

  async function reapply(rowId: string) {
    const error = rowErrors[rowId]
    if (!error) return
    const fresh = await load()
    if (fresh) await save(rowId, error.patch, fresh.revision)
  }

  async function reloadRow(rowId: string) {
    setRowErrors((prev) => without(prev, [rowId]))
    await load()
  }

  return { pending, rowErrors, setRowErrors, savedAt, setSavedAt, save, reapply, reloadRow }
}

type Rows = Pick<ReturnType<typeof useRowSaves>, "setRowErrors" | "setSavedAt">

/** Back to the defaults underneath, for every value or for the repository's own ones. */
function useDefaultsReset(server: Server, { setRowErrors, setSavedAt }: Rows) {
  const { api, state, take, override, setOverride, projectTarget } = server
  const [busy, setBusy] = useState(false)

  async function run(step: () => Promise<void>) {
    setBusy(true)
    try {
      await step()
    } catch (err) {
      setRowErrors({ [RESET]: { ...failure(err), patch: {} } })
    } finally {
      setBusy(false)
    }
  }

  /** The repository follows the person's defaults again. */
  async function dropOverride(
    from: StandardDefaultsApi,
    target: StandardDefaultsTarget,
    revision: string,
  ) {
    await from.reset(target, revision)
    take(await from.read(target))
    setOverride(false)
  }

  async function reset() {
    if (!api || !state) return
    await run(async () => {
      if (override && projectTarget) await dropOverride(api, projectTarget, state.revision)
      else take(await api.reset(PERSONAL, state.revision))
      setRowErrors({})
      setSavedAt(RESET)
    })
  }

  async function toggleOverride(next: boolean) {
    if (next) return setOverride(true)
    if (!api || !projectTarget || !state) return
    if (Object.keys(state.project).length === 0) return setOverride(false)
    await run(() => dropOverride(api, projectTarget, state.revision))
  }

  return { busy, reset, toggleOverride }
}

export function useStandardDefaults({
  initialSpec,
  project,
  api,
  onSpecChange,
}: {
  /** Effective Standard until the defaults route answers. */
  initialSpec: FactorySpec
  project: Project
  api: StandardDefaultsApi | null
  onSpecChange: OnSpecChange
}) {
  const projectTarget = useProjectTarget(project)
  const server = { ...useServerDefaults(api, projectTarget, onSpecChange), api, projectTarget }
  const rows = useRowSaves(server)
  const reset = useDefaultsReset(server, rows)
  const { state, override, loadError, load } = server

  const spec = state?.spec ?? initialSpec
  const confirmed = useMemo(() => paramValues(spec), [spec])
  const builtin = state?.builtin ?? confirmed
  const base = override && state ? { ...builtin, ...state.personal } : builtin
  return {
    ...rows,
    ...reset,
    spec,
    override,
    loadError,
    load,
    values: { ...confirmed, ...rows.pending } as Patch,
    changed: new Set(changedKeys(confirmed, base, spec)),
    canWrite: api !== null && state !== null,
  }
}

export type StandardDefaults = ReturnType<typeof useStandardDefaults>
