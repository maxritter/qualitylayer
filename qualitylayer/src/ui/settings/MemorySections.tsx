// Subscription helpers and static settings sections for Settings › Memory.

import { BrainIcon, GitBranchIcon, ImportIcon, PlayIcon } from "lucide-react"
import type { MutableRefObject, ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import type {
  MemoryApi,
  MemoryOverview,
  MemoryPage,
  MemoryPreview,
  MemoryQuery,
  MemorySettings,
  MemorySource,
} from "../../memory-contracts.ts"
import { MemoryRepository } from "./MemoryRepository.tsx"
import {
  LESSONS_PAGE,
  type LessonState,
  MemoryFailure,
  memoryCount,
  memoryMessage,
  RECENT_SIZE,
} from "./memory-shared.tsx"
import { SettingRow, SettingsGroup, SettingsMore } from "./Rows.tsx"

export function subscribeMemoryOverview(
  api: MemoryApi | undefined,
  setOverview: (next: MemoryOverview | null) => void,
  setError: (next: string | null) => void,
): (() => void) | undefined {
  if (!api) return undefined
  let live = true
  setError(null)
  api
    .overview()
    .then((result) => {
      if (live) setOverview(result)
    })
    .catch((reason) => {
      if (live) setError(memoryMessage(reason))
    })
  return () => {
    live = false
  }
}

export function subscribeMemoryList(params: {
  api: MemoryApi | undefined
  query: string
  projectId: string | undefined
  source: MemorySource | "all"
  lessonState: LessonState
  cursor: string | undefined
  readScope: MutableRefObject<{ api: MemoryApi; key: string } | null>
  setLoading: (loading: boolean) => void
  setListError: (error: string | null) => void
  setPage: (page: MemoryPage<MemoryPreview> | null) => void
  setChangedCount: (count: number) => void
}): (() => void) | undefined {
  const { api, query, projectId, source, lessonState, cursor, readScope } = params
  if (!api) return undefined
  let live = true
  params.setLoading(true)
  params.setListError(null)
  const key = JSON.stringify([query, projectId, source, lessonState, cursor])
  if (readScope.current?.api !== api || readScope.current.key !== key) params.setPage(null)
  readScope.current = { api, key }
  const filtered = Boolean(query || projectId || source !== "all" || lessonState !== "active")
  const filter: MemoryQuery = {
    query: query || undefined,
    project: projectId,
    source,
    cursor,
    limit: filtered ? LESSONS_PAGE : RECENT_SIZE,
    state: lessonState === "retired" ? "retired" : "active",
    ...(lessonState === "changed" ? { sources: "changed" as const } : {}),
  }
  api
    .list(filter)
    .then((result) => {
      if (!live) return
      params.setPage(result)
      if (result.changed !== undefined) params.setChangedCount(result.changed)
    })
    .catch((reason) => {
      if (!live) return
      params.setPage(null)
      params.setListError(memoryMessage(reason))
    })
    .finally(() => {
      if (live) params.setLoading(false)
    })
  return () => {
    live = false
  }
}

export async function runSaveMemorySettings(params: {
  api: MemoryApi | undefined
  patch: Partial<MemorySettings>
  setSaving: (v: boolean) => void
  setOverviewError: (v: string | null) => void
  setOverview: (updater: (current: MemoryOverview | null) => MemoryOverview | null) => void
}): Promise<void> {
  if (!params.api) return
  params.setSaving(true)
  params.setOverviewError(null)
  try {
    const settings = await params.api.settings(params.patch)
    params.setOverview((current) =>
      current ? { ...current, enabled: settings.enabled, sessions: settings.sessions } : current,
    )
  } catch (reason) {
    params.setOverviewError(memoryMessage(reason))
  } finally {
    params.setSaving(false)
  }
}

export function MemorySettingsSection({
  overview,
  overviewError,
  saving,
  onSave,
  onRefresh,
}: {
  overview: MemoryOverview | null
  overviewError: string | null
  saving: boolean
  onSave: (patch: Partial<MemorySettings>) => void
  onRefresh: () => void
}) {
  const allRecommended = Boolean(overview?.enabled && overview?.sessions)
  return (
    <SettingsGroup title="Local memory" end={allRecommended ? "All recommended" : undefined}>
      <SettingRow
        icon={<BrainIcon className="size-[15px]" />}
        label="Remember useful lessons"
        hint="Agents save what they learn in tasks and sessions."
        stay
      >
        <Switch
          aria-label="Remember useful lessons"
          checked={overview?.enabled ?? true}
          disabled={!overview || saving}
          onCheckedChange={(enabled) => onSave({ enabled })}
        />
      </SettingRow>
      <SettingRow
        icon={<PlayIcon className="size-[15px]" />}
        label="Lessons in every session"
        hint="Agents start with relevant lessons, yours included."
        stay
      >
        <Switch
          aria-label="Lessons in every session"
          checked={overview?.sessions ?? true}
          disabled={!overview || saving}
          onCheckedChange={(sessions) => onSave({ sessions })}
        />
      </SettingRow>
      {overviewError ? (
        <MemoryFailure error={overviewError} retry={onRefresh} />
      ) : !overview ? (
        <p className="q-memory-note" role="status">
          Loading memory settings…
        </p>
      ) : null}
      {overview && !overview.enabled ? (
        <p role="status" className="q-memory-note">
          Paused. QualityLayer stops saving and using lessons. Your stored memories stay here.
        </p>
      ) : null}
    </SettingsGroup>
  )
}

export function MemoryGitBoundaryTable() {
  return (
    <SettingsGroup
      title="What travels in Git"
      end="Independent sharing switches"
      testId="memory-git-boundaries"
    >
      <div className="q-mem-boundary-wrap">
        <table className="q-mem-boundary" aria-label="What travels in Git">
          <thead>
            <tr>
              <th scope="col">Scope</th>
              <th scope="col">Location</th>
              <th scope="col">Sharing boundary</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>Factories</strong>
              </td>
              <td>
                <code>.qualitylayer/factories/&lt;name&gt;/</code>
              </td>
              <td>Shared process in Git. Sharing a factory never opts into lesson sharing.</td>
            </tr>
            <tr>
              <td>
                <strong>Project lessons</strong>
              </td>
              <td>
                <code>docs/memories/&lt;computer&gt;/</code>
              </td>
              <td>Shared lessons, controlled by its own per-project sharing switch.</td>
            </tr>
            <tr>
              <td>
                <strong>Yours</strong>
              </td>
              <td>
                <code>Only on this computer</code>
              </td>
              <td>Outside both. Never enters Git, webhooks, PR text or factory exports.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </SettingsGroup>
  )
}

export function MemorySharingSection({
  api,
  overview,
  refresh,
  onManageProjects,
  removed,
}: {
  api: MemoryApi
  overview: MemoryOverview | null
  refresh: () => void
  onManageProjects: (el: HTMLElement) => void
  removed?: ReactNode
}) {
  if (api.repository) {
    return (
      <>
        <MemoryRepository
          api={api}
          repository={api.repository}
          overview={overview}
          changed={refresh}
          removed={removed}
        />
        <MemoryGitBoundaryTable />
      </>
    )
  }
  const end = overview
    ? overview.sharedProjects
      ? `${overview.sharedProjects.shared} of ${overview.sharedProjects.total} projects sharing through Git`
      : memoryCount(overview.projects, "project")
    : undefined
  return (
    <>
      <SettingsGroup title="Share project lessons" end={end}>
        <SettingRow
          icon={<GitBranchIcon className="size-[15px]" />}
          label="Share through Git"
          hint="A shared project's lessons go into your next commit. Lessons about you and your answers stay here."
        >
          <Button
            type="button"
            variant="outline"
            onClick={(event) => onManageProjects(event.currentTarget)}
          >
            Manage projects
          </Button>
        </SettingRow>
      </SettingsGroup>
      <MemoryGitBoundaryTable />
      {removed}
    </>
  )
}

export function MemoryImportSection({
  hasRepository,
  onOpenImport,
}: {
  hasRepository: boolean
  onOpenImport: (el: HTMLElement) => void
}) {
  return (
    <SettingsGroup title="Import">
      <SettingRow
        label="Memories from Pilot Shell"
        icon={<ImportIcon className="size-[15px]" />}
        hint="Import saved knowledge from a Pilot folder, database, backup or exported files. Imported lessons stay private."
      >
        <Button
          type="button"
          variant="outline"
          onClick={(event) => onOpenImport(event.currentTarget)}
        >
          Import from Pilot Shell
        </Button>
      </SettingRow>
      <SettingsMore summary="Where memories go">
        {hasRepository ? null : (
          <p className="q-sg-foot">
            Lessons stay on this computer until you enable repository sharing; lessons about you and
            your answers in tasks always stay here. Shared lessons are included in your normal
            commit and reach teammates after you push. Each person's lessons sit in{" "}
            <code>docs/memories/&lt;yours&gt;/</code> with a LESSONS.md that QualityLayer rewrites
            and never reads back. Anyone with access to the repository can read them. You choose
            sharing per repository, and your choices apply only on this computer.
          </p>
        )}
        <p className="q-sg-foot">
          Recalled lessons become part of the agent’s task context and can reach its usual model
          provider. Your Claude Code and Codex memory settings stay as you configured them.
        </p>
      </SettingsMore>
    </SettingsGroup>
  )
}
