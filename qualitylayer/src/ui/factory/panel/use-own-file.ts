// The settings of a factory in a repository: chosen in the panel, kept as the unsaved factory.yaml of
// this browser, written to the file with Save. Committing stays with the person.
import { useEffect, useState } from "react"
import type { FactorySpec } from "../../../factory-contracts.ts"
import { getDraft } from "../factory-drafts.ts"
import { errorWords } from "../factory-format.ts"
import { changedKeys, paramValues } from "../standard-config.ts"
import type { FactoryDetail, FactorySource } from "../studio/use-factory-detail.ts"
import { type YamlEdits, yamlDraftKey } from "../studio/use-factory-yaml.ts"
import { choose, resets } from "./approvals.ts"
import {
  countEdits,
  editsOf,
  joined,
  NO_EDITS,
  type OwnEdits,
  real,
  sameLines,
  withEdits,
} from "./own-edits.ts"
import type { OwnFile } from "./panel-model.ts"
import type { PanelValues } from "./panel-values.ts"

type FileText = { content: string; digest: string }

/** factory.yaml as it is on disk, read again with every change of the folder. */
function useFileText({ api, activeRef }: FactorySource, treeDigest: string): FileText | null {
  const [text, setText] = useState<FileText | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the digest moves with the files
  useEffect(() => {
    let current = true
    setText(null)
    api.readFile(activeRef, "factory.yaml").then(
      ({ content, digest }) => {
        if (current) setText({ content, digest })
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [api, activeRef, treeDigest])
  return text
}

/** Saving, and what kept the last save from happening. */
function useSaving({ commit, discard }: YamlEdits) {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  async function save() {
    setSaving(true)
    setProblem(null)
    try {
      const result = await commit()
      if ("conflict" in result) setProblem("factory.yaml changed on disk. Compare it in the YAML.")
      else setSaved((count) => count + 1)
    } catch (cause) {
      setProblem(errorWords(cause, "Could not save factory.yaml."))
    } finally {
      setSaving(false)
    }
  }
  return {
    saving,
    saved,
    problem,
    save: () => void save(),
    discard: () => {
      setProblem(null)
      discard()
    },
  }
}

type OwnFactory = {
  source: FactorySource
  detail: FactoryDetail
  edits: YamlEdits
  /** As the file has it, and as the unsaved text leaves it. */
  saved: FactorySpec
  edited: FactorySpec
  repository: string
  /** Values rest while the file cannot be read or an agent works on it. */
  rests: boolean
  inYaml: boolean
}

/** Puts the person's edits into the unsaved text, or drops it once it says what the file says. */
function useEditing({ source, detail, edits, saved, edited }: OwnFactory) {
  const [refused, setRefused] = useState<{ row: string; message: string; again: OwnEdits } | null>(
    null,
  )
  const file = useFileText(source, detail.treeDigest)
  const draft = getDraft(yamlDraftKey(source.activeRef))
  const now = draft ? editsOf(saved, edited) : NO_EDITS
  const typed = Boolean(draft && file && !sameLines(draft.content, withEditsOr(file.content, now)))

  function change(row: string, next: OwnEdits) {
    setRefused(null)
    if (!file) return
    try {
      const all = real(saved, joined(now, next))
      if (typed && draft) edits.put(withEdits(draft.content, next), draft.baseDigest)
      else if (countEdits(all) === 0 && !edits.isSending()) edits.discard()
      else edits.put(withEdits(file.content, all), file.digest)
    } catch (cause) {
      setRefused({ row, message: errorWords(cause, "Could not change it."), again: next })
    }
  }
  return {
    now,
    unsaved: draft !== undefined,
    typed,
    change,
    ready: file !== null,
    refused: refused ? [{ row: refused.row, message: refused.message }] : [],
    retry: () => refused && change(refused.row, refused.again),
  }
}

/** The file's text with the edits, or as it is where one of them has no place in it. */
function withEditsOr(content: string, edits: OwnEdits): string {
  try {
    return withEdits(content, edits)
  } catch {
    return content
  }
}

export function useOwnFile(factory: OwnFactory): { values: PanelValues; own: OwnFile } {
  const { saved, edited, repository, rests, inYaml } = factory
  const { save, discard, ...saving } = useSaving(factory.edits)
  const { now, unsaved, typed, change, ready, refused, retry } = useEditing(factory)
  const base = paramValues(saved)
  const values = paramValues(edited)
  const pageFile = (stageId: string) => saved.blueprint.stages[stageId]?.page?.file
  return {
    values: {
      values,
      base,
      changed: new Set(unsaved ? changedKeys(values, base, saved) : []),
      writes: ready && !rests,
      saving: saving.saving,
      saved: saving.saved,
      refused,
      loadError: null,
      reload: () => undefined,
      retry,
      choose: (id, value) => change(id, { ...NO_EDITS, params: choose(values, id, value) }),
      reset: (row, ids) =>
        change(row, {
          ...NO_EDITS,
          params: Object.fromEntries(
            resets(values, ids).flatMap((id) => (base[id] === undefined ? [] : [[id, base[id]]])),
          ),
        }),
      resetAll: discard,
    },
    own: {
      repository,
      inYaml,
      rests,
      unsaved: countEdits(now),
      typed,
      saving: saving.saving,
      problem: saving.problem,
      save,
      discard,
      memoryBefore: (stageId) =>
        now.memory[stageId] === undefined ? undefined : saved.blueprint.stages[stageId]?.memory,
      setMemory: (stageId, policy) =>
        change(`memory:${stageId}`, { ...NO_EDITS, memory: { [stageId]: policy } }),
      pageRemoved: (stageId) => now.pages[stageId] === null,
      setPage: (stageId, stays) =>
        change(`page:${stageId}`, {
          ...NO_EDITS,
          pages: { [stageId]: stays ? (pageFile(stageId) ?? null) : null },
        }),
    },
  }
}
