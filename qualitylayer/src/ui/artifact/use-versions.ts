// The versions of the page that is open: which one is on the screen, what is new since the person looked,
// an older one in its place, and two of them beside each other.

import { useEffect, useRef, useState } from "react"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import { subscribeEventCount, useQuery } from "../hooks.ts"
import type { ArtifactManager } from "./artifact-manager.ts"
import { useNews, versionKey } from "./seen-versions.ts"
import { useActions } from "./use-version-actions.ts"

export type CompareLook = "side" | "slider"
/** `from` and `to` are the numbers two versions have now; 0 is the page a draft builds on. */
export type Comparing = { from: number; to: number; look: CompareLook }
/** What a draft builds on: the Library's page, offered beside the versions. */
export type CompareBase = { label: string; load: () => Promise<string> }

/** A menu elsewhere asked to compare this draft with its base: done once its page is open. */
let asked: string | undefined
export const compareOnOpen = (file: string) => {
  asked = file
}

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
/** The page a draft builds on, which is no version and has no id. */
const BASE = "base"

/** The two that are compared, by the numbers they have now; none once one of them is gone. */
function comparingOf(
  { from, to, look }: { from: string; to: string; look: CompareLook },
  numberOf: (id: string) => number | undefined,
): Comparing | undefined {
  const [a, b] = [numberOf(from), numberOf(to)]
  return a === undefined || b === undefined ? undefined : { from: a, to: b, look }
}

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

/** What the person chose to see, held by its id: a join gives the versions other numbers. */
function useChosen(key: string, list: readonly { version: number; id: string }[], drawn?: number) {
  const [older, setOlder] = useState<{ key: string; id: string | undefined }>()
  const [pair, setPair] = useState<{ key: string; from: string; to: string; look: CompareLook }>()
  const idOf = (version: number) =>
    version === 0 ? BASE : list.find((each) => each.version === version)?.id
  const numberOf = (id: string | undefined) =>
    id === BASE ? 0 : list.find((each) => each.id === id)?.version
  return {
    idOf,
    shown: (older?.key === key ? numberOf(older.id) : undefined) ?? drawn,
    comparing: pair?.key === key ? comparingOf(pair, numberOf) : undefined,
    pair: (from: number, to: number, look = pair?.look ?? "side") =>
      setPair({ key, from: idOf(from) ?? "", to: idOf(to) ?? "", look }),
    close: () => setPair(undefined),
    show: (version: number) => {
      setPair(undefined)
      setOlder(version === drawn ? undefined : { key, id: idOf(version) })
    },
    reset: () => {
      setOlder(undefined)
      setPair(undefined)
    },
  }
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
  const [news, forget] = useNews(key, list, waiting === null && newest !== undefined)
  const { idOf, shown, comparing, reset, ...choose } = useChosen(key, list, drawn)
  const compare = (from: number, to: number, look?: CompareLook) => {
    forget()
    choose.pair(from, to, look)
  }
  /** The version before `version` that is still kept, or the newest beside an older one. */
  const besides = (version: number) => {
    const before = list.find((each) => each.version < version)?.version
    return version === newest ? (before ?? (base ? 0 : undefined)) : newest
  }
  useAsked(base !== undefined ? manager?.file : undefined, newest, compare)
  const actions = useActions({ manager, onMade, key, idOf, reset, reload })
  const can = canChange(manager)
  return {
    list,
    newest,
    shown,
    drawn,
    idOf,
    /** An older version stands in the page's place. */
    older: shown !== undefined && shown !== drawn ? shown : undefined,
    comparing,
    base,
    news,
    can,
    besides,
    compare,
    close: choose.close,
    show: (version: number) => {
      forget()
      choose.show(version)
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
