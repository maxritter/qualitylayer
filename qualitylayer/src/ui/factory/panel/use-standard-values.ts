// Standard's values as the server holds them, the person's own or one repository's, and the writes that
// change them. Every choice saves at once, one after the other; a refused one shows the saved value again
// and says why on its row.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import type {
  StandardDefaultsApi,
  StandardDefaultsState,
  StandardDefaultsTarget,
} from "../../api-factories.ts"
import { ApiError } from "../../http.ts"
import { errorWords } from "../factory-format.ts"
import { paramValues } from "../standard-config.ts"
import { asTasksGet, choose, resets } from "./approvals.ts"
import { ALL_ROWS, type PanelValues, type ParamPatch } from "./panel-values.ts"
import {
  type Change,
  type RefusedChange,
  settable,
  stillRefused,
  takesAllBack,
  type Write,
  withChanges,
} from "./standard-writes.ts"

function failure(cause: unknown): string {
  const status = cause instanceof ApiError ? cause.status : 0
  if (status === 409) return "Changed elsewhere since this page loaded."
  if (status === 403) return "Open the App to change Standard."
  return errorWords(cause, "Could not save.")
}

type Repository = { id: string; checkoutId?: string } | null

function useTarget(repository: Repository): StandardDefaultsTarget {
  const projectId = repository?.id ?? ""
  const checkoutId = repository?.checkoutId ?? ""
  return useMemo(
    () =>
      projectId
        ? { scope: "project", projectId, ...(checkoutId ? { checkoutId } : {}) }
        : { scope: "personal" },
    [projectId, checkoutId],
  )
}

const placeOf = ({ scope, projectId = "" }: StandardDefaultsTarget): string =>
  `${scope} ${projectId}`

const PERSONAL: StandardDefaultsTarget = { scope: "personal" }

/** The values under a repository's own: the person's, wherever they are kept. */
async function underneath(api: StandardDefaultsApi, target: StandardDefaultsTarget) {
  return target.scope === "project" ? paramValues((await api.read(PERSONAL)).spec) : null
}

type Held = {
  target: StandardDefaultsTarget
  state: StandardDefaultsState
  /** The values under a repository's own. */
  yours: ParamPatch | null
}
type Waiting = Change & { id: number; target: StandardDefaultsTarget }

/** One thing after the other: reads and writes never meet, so no answer is older than the last one. */
function useInOrder() {
  const last = useRef<Promise<unknown>>(Promise.resolve())
  return useCallback((step: () => Promise<void>) => {
    last.current = last.current.then(step)
  }, [])
}

/** What the server answered last for this target, read again when another repository is picked. */
function useServerState(
  api: StandardDefaultsApi | null,
  target: StandardDefaultsTarget,
  onSpecChange: ((spec: FactorySpec) => void) | undefined,
) {
  const [held, setHeld] = useState<Held | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const known = useRef<Held | null>(null)
  const open = useRef(target)
  open.current = target
  const tell = useRef(onSpecChange)
  tell.current = onSpecChange

  const take = useCallback((next: Held) => {
    known.current = next
    if (next.target !== open.current) return
    setHeld(next)
    tell.current?.(next.state.spec)
  }, [])
  const read = useCallback(
    async (from: StandardDefaultsTarget): Promise<Held | null> => {
      if (!api) return null
      const [state, yours] = await Promise.all([api.read(from), underneath(api, from)])
      return { target: from, state, yours }
    },
    [api],
  )
  const load = useCallback(async () => {
    if (target !== open.current) return
    try {
      const next = await read(target)
      if (next) take(next)
      setLoadError(null)
    } catch (cause) {
      if (target === open.current) setLoadError(errorWords(cause, "Could not read these values."))
    }
  }, [target, read, take])

  return { held: held?.target === target ? held : null, known, take, read, load, loadError }
}

type Server = ReturnType<typeof useServerState>

/** Writes one change from the state the one before it left. */
async function store(
  api: StandardDefaultsApi | null,
  { known, take, read }: Server,
  { write, target }: Waiting,
): Promise<void> {
  if (!api) return
  const from = known.current?.target === target ? known.current : await read(target)
  if (!from) return
  const { overlayRevision } = from.state
  const state = takesAllBack(write)
    ? await api.reset(target, overlayRevision)
    : await api.write(target, write, overlayRevision)
  take({ ...from, state })
}

/** The changes on their way to the server, in their order, and what became of them. */
function useWrites(
  api: StandardDefaultsApi | null,
  target: StandardDefaultsTarget,
  server: Server,
) {
  const { known, load } = server
  const inOrder = useInOrder()
  const [waiting, setWaiting] = useState<readonly Waiting[]>([])
  const [refused, setRefused] = useState<readonly RefusedChange[]>([])
  const [saved, setSaved] = useState(0)
  const count = useRef({ next: 0, open: 0, failed: false })

  useEffect(() => inOrder(load), [load, inOrder])
  const here = placeOf(target)

  async function settle(change: Waiting) {
    const { at, row, write } = change
    try {
      await store(api, server, change)
    } catch (cause) {
      count.current.failed = true
      setRefused((all) => [
        ...stillRefused(all, change),
        { at, row, write, message: failure(cause) },
      ])
      // The next one, and a second try, start from what is stored now.
      known.current = null
      await load()
    }
    count.current.open -= 1
    // A refused choice never keeps looking chosen: the saved value shows again.
    setWaiting((all) => all.filter(({ id }) => id !== change.id))
    if (count.current.open === 0 && !count.current.failed) setSaved((n) => n + 1)
  }

  function send(row: string, write: Write) {
    const { current } = count
    if (current.open === 0) current.failed = false
    current.open += 1
    current.next += 1
    const next: Waiting = { at: here, row, write, id: current.next, target }
    setRefused((all) => stillRefused(all, next))
    setWaiting((all) => [...all, next])
    inOrder(() => settle(next))
  }
  return {
    waiting: waiting.filter(({ at }) => at === here),
    refused: refused.filter(({ at }) => at === here),
    saved,
    send,
    reload: () => inOrder(load),
  }
}

export function useStandardValues({
  initialSpec,
  repository,
  api,
  onSpecChange,
}: {
  /** Standard as the factory's own read gave it, until its values are read. */
  initialSpec: FactorySpec
  repository: Repository
  api: StandardDefaultsApi | null
  onSpecChange?: (spec: FactorySpec) => void
}): PanelValues {
  const target = useTarget(repository)
  const server = useServerState(api, target, onSpecChange)
  const { waiting, refused, saved, send, reload } = useWrites(api, target, server)
  const { held, loadError } = server

  const spec = held?.state.spec ?? initialSpec
  const stored = paramValues(spec)
  const base = asTasksGet({ ...(held?.yours ?? held?.state.builtin ?? stored) })
  const values = asTasksGet(withChanges(stored, waiting, base))
  const own = repository && held ? { state: held.state, changes: waiting } : null
  return {
    values,
    base,
    changed: settable({ values, base, spec }, own),
    writes: held !== null,
    saving: waiting.length > 0,
    saved,
    refused,
    loadError,
    reload,
    retry: (row) => {
      const again = refused.find((each) => each.row === row)
      if (again) send(row, again.write)
    },
    choose: (id, value) => send(id, choose(values, id, value)),
    reset: (row, ids) => send(row, Object.fromEntries(resets(values, ids).map((id) => [id, null]))),
    resetAll: () => send(ALL_ROWS, {}),
  }
}
