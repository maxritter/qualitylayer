// The versions of the page that is open: which one is on the screen, what is new since the person looked,
// an older one in its place, and two of them beside each other.

import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import type { ArtifactMutation } from "../../core/artifact/workspace.ts"
import { subscribeEventCount, useQuery } from "../hooks.ts"
import type { ArtifactManager } from "./artifact-manager.ts"
import { noteSeenVersion, useNews, versionKey } from "./seen-versions.ts"

export type CompareLook = "side" | "slider"
/** `from` and `to` are version numbers; 0 is the page a draft builds on. */
export type Comparing = { from: number; to: number; look: CompareLook }
/** What a draft builds on: the Library's page, offered beside the versions. */
export type CompareBase = { label: string; load: () => Promise<string> }

/** A menu elsewhere asked to compare this draft with its base: done once its page is open. */
let asked: string | undefined
export const compareOnOpen = (file: string) => {
  asked = file
}

const problem = (cause: unknown) =>
  toast.error(cause instanceof Error ? cause.message : "That did not work. Try again.")

function useAsked(
  file: string | undefined,
  newest: number | undefined,
  compare: (from: number, to: number) => void,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked once, when the draft's page is there
  useEffect(() => {
    if (newest === undefined || asked === undefined || asked !== file) return
    asked = undefined
    compare(0, newest)
  }, [newest, file])
}

/** One change of the artifact against the page as it is now. */
async function change(
  { api, where, file, onChanged }: ArtifactManager,
  onMade: (revision: string) => void,
  make: (expected: string) => ArtifactMutation,
) {
  if (!api.artifactSource || !api.artifactMutate) throw new Error("Open this page on its computer.")
  const { revision } = await api.artifactSource(where, file)
  const done = await api.artifactMutate(where, file, make(revision))
  onMade(done.revision)
  onChanged(file)
}

/** The version on the screen: the one with its text, else the newest, or the one before where that waits. */
const drawnOf = (
  list: readonly { version: number; revision: string }[],
  now: string | undefined,
  waits: boolean,
) => (list.find(({ revision }) => revision === now) ?? list[waits ? 1 : 0])?.version

/** What Compare opens with: the older version on the screen, or the one seen last, and the newest. */
function startOf(
  list: readonly { version: number }[],
  { shown, seen }: { shown: number | undefined; seen: number | undefined },
) {
  const newest = list[0]?.version ?? 0
  const from = shown !== undefined && shown < newest ? shown : seen
  return from === undefined ? undefined : list.find((each) => each.version <= from)?.version
}

const canChange = (on: ArtifactManager | undefined) =>
  on !== undefined && !on.readOnly && !on.fixed && on.api.artifactMutate !== undefined

const NONE: never[] = []

function useList(manager: ArtifactManager | undefined, revisions: string) {
  const read = manager?.api.artifactVersions
  const key = manager && read ? versionKey(manager.where, manager.file) : ""
  const { data, reload } = useQuery(
    async () => ({ key, rows: manager && read ? await read(manager.where, manager.file) : NONE }),
    [key, revisions],
  )
  useEffect(() => (key ? subscribeEventCount("artifacts", reload) : undefined), [key, reload])
  // The list stays while it is read again, or the number beside the title would vanish for a moment.
  const last = useRef(data)
  if (data) last.current = data
  return { key, list: last.current?.key === key ? last.current.rows : NONE, reload }
}

/** "Use this version" and joining, each with its Undo. */
function useActions({
  manager,
  onMade,
  key,
  reset,
  reload,
}: {
  manager: ArtifactManager | undefined
  onMade: (revision: string) => void
  key: string
  reset: () => void
  reload: () => void
}) {
  const act = async (run: (on: ArtifactManager) => Promise<unknown>) => {
    try {
      if (manager) await run(manager)
      reset()
      reload()
    } catch (cause) {
      problem(cause)
    }
  }
  const undo = (words: string, description: string, action: "undoRestore" | "part") => {
    const back = () => void act((on) => change(on, onMade, (expected) => ({ action, expected })))
    toast.success(words, { description, action: { label: "Undo", onClick: back } })
  }
  return {
    use: (version: number) =>
      act(async (on) => {
        const id = `v${version}`
        await change(on, onMade, (expected) => ({ action: "restore", id, expected }))
        const made = (await on.api.artifactVersions?.(on.where, on.file))?.[0]?.version ?? 0
        noteSeenVersion(key, made)
        const words = `Version ${version} is now version ${made}`
        undo(words, `Versions 1 to ${made - 1} are still there.`, "undoRestore")
      }),
    join: (older: string[], own: number) =>
      act(async (on) => {
        await change(on, onMade, (expected) => ({ action: "join", older, expected }))
        noteSeenVersion(key, own)
        undo("Joined", `This page is now version ${own}.`, "part")
      }),
  }
}

/** "from 09:55", with the day where it was not today. */
function timeOf(list: readonly { version: number; at: number }[], version: number): string {
  const at = list.find((each) => each.version === version)?.at
  if (at === undefined) return ""
  const date = new Date(at)
  const today = date.toDateString() === new Date().toDateString()
  const clock = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const
  const day = { day: "numeric", month: "short" } as const
  return `from ${date.toLocaleString("en-GB", today ? clock : { ...day, ...clock })}`
}

export function useVersions({
  manager,
  html,
  waiting,
  base,
  onMade,
}: {
  manager: ArtifactManager | undefined
  /** The page on the screen. */
  html: string | null
  /** A newer page, held back while the person writes or edits. */
  waiting: string | null
  base: CompareBase | undefined
  /** The person's own click made this text the page: no news to them. */
  onMade: (revision: string) => void
}) {
  const now = shownArtifactRevision(html)
  const { key, list, reload } = useList(manager, `${now}:${shownArtifactRevision(waiting)}`)
  const newest = list[0]?.version
  const drawn = drawnOf(list, now, waiting !== null)
  const [older, setOlder] = useState<{ key: string; version: number }>()
  const [pair, setPair] = useState<Comparing & { key: string }>()
  const [news, forget] = useNews(key, list, waiting === null && newest !== undefined)
  const known = (version: number) => list.some((each) => each.version === version)
  const shown = older?.key === key && known(older.version) ? older.version : drawn
  const comparing = pair?.key === key ? pair : undefined
  const reset = () => {
    setOlder(undefined)
    setPair(undefined)
  }
  const compare = (from: number, to: number, look = pair?.look ?? "side") => {
    forget()
    setPair({ key, from, to, look })
  }
  /** The version before `version` that is still kept, or the newest beside an older one. */
  const besides = (version: number) => {
    const before = list.find((each) => each.version < version)?.version
    return version === newest ? (before ?? (base ? 0 : undefined)) : newest
  }
  useAsked(base !== undefined ? manager?.file : undefined, newest, compare)
  const actions = useActions({ manager, onMade, key, reset, reload })
  const can = canChange(manager)
  return {
    list,
    newest,
    shown,
    drawn,
    /** An older version stands in the page's place. */
    older: shown !== undefined && shown !== drawn ? shown : undefined,
    comparing,
    base,
    news,
    can,
    besides,
    compare,
    close: () => setPair(undefined),
    show: (version: number) => {
      setPair(undefined)
      forget()
      setOlder(version === drawn ? undefined : { key, version })
    },
    reset,
    /** What Compare opens with: what was seen last, or the older version on the screen. */
    compareDefault: () => {
      if (newest === undefined) return
      const from = startOf(list, { shown, seen: news?.from }) ?? besides(newest)
      compare(from ?? newest, newest)
    },
    ...actions,
    nameOf: (version: number) => (version === 0 ? (base?.label ?? "") : `v${version}`),
    timeOf: (version: number) => timeOf(list, version),
    /** The number a saved text has, where it is one of the versions. */
    numberOf: (revision: string | undefined) =>
      list.find((each) => each.revision === revision)?.version,
  }
}

export type Versions = ReturnType<typeof useVersions>
