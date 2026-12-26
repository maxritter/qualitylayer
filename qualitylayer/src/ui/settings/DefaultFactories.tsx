// Settings › General › New tasks: which factory a new task starts with. One default for this
// computer and the link to Standard's own defaults (Standard's, whichever factory is the default),
// then Repository overrides: the repositories that follow the default as one count, and only the
// pinned ones as rows. A default only chooses the factory a new task starts with: it never starts,
// stops or grants anything to an automation, and the New task picker still chooses per launch.
// Only launchable task factories are offered. A choice saves at once; a refused save goes back to
// the last saved value and says why beside its row.

import { ArrowRightIcon, PackageIcon, SlidersHorizontalIcon } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  type FactoryBrowserApi,
  type FactoryDiscoveryEntry,
  STANDARD_FACTORY_ID,
} from "../../factory-contracts.ts"
import type { Api, Config, Project } from "../api.ts"
import { routeHash } from "../hooks.ts"
import {
  builtinTaskFactories,
  factoryName,
  nameOfId,
  repoOptions,
  repoTaskFactories,
} from "./default-factory-options.ts"
import {
  type FactoryCatalog,
  persist,
  pickOptions,
  RowProblem,
  type SaveSetting,
  useSavedChoice,
} from "./default-factory-parts.tsx"
import { RepositoryOverrides } from "./RepositoryOverrides.tsx"
import { Pick, SettingRow, SettingsGroup } from "./Rows.tsx"
import "./default-factory.css"

export type { SaveSetting }

type Lists = Record<string, readonly FactoryDiscoveryEntry[] | "failed">

/** A repository's own task factories; null until its list is read, or when it could not be. */
function ownTaskFactories(list: Lists[string] | undefined) {
  return list === undefined || list === "failed" ? null : repoTaskFactories(list)
}

/** The registered repositories and the built-ins; a repository's own list is read when needed. */
function useFactoryCatalog(
  api: Api | undefined,
  factoryApi: Pick<FactoryBrowserApi, "list"> | undefined,
): FactoryCatalog {
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [lists, setLists] = useState<Lists>({})
  const [builtinList, setBuiltinList] = useState<readonly FactoryDiscoveryEntry[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  // Each reading of the catalog is a generation: Retry reads the repositories' own lists again.
  const [generation, setGeneration] = useState(0)
  const token = useRef(0)
  const asked = useRef(new Set<string>())
  const load = useCallback(() => {
    const at = ++token.current
    asked.current = new Set()
    setGeneration(at)
    setProblem(null)
    setLists({})
    Promise.resolve()
      .then(() => api?.projects() ?? [])
      .then(
        (found) => token.current === at && setProjects(found),
        (cause) => {
          if (token.current !== at) return
          setProjects([])
          setProblem(cause instanceof Error ? cause.message : "Request failed")
        },
      )
    if (factoryApi === undefined) return
    Promise.resolve()
      .then(() => factoryApi.list("builtin"))
      .then(
        (res) => token.current === at && setBuiltinList(res.factories),
        () => {},
      )
  }, [api, factoryApi])
  const read = useCallback(
    (projectId: string) => {
      const at = generation
      if (factoryApi === undefined || token.current !== at || asked.current.has(projectId)) return
      asked.current.add(projectId)
      Promise.resolve()
        .then(() => factoryApi.list(projectId))
        .then(
          (res) =>
            token.current === at && setLists((held) => ({ ...held, [projectId]: res.factories })),
          () => token.current === at && setLists((held) => ({ ...held, [projectId]: "failed" })),
        )
    },
    [factoryApi, generation],
  )
  useEffect(() => {
    load()
    return () => {
      token.current += 1
    }
  }, [load])
  const builtins = builtinTaskFactories([
    builtinList,
    ...Object.values(lists).filter((list) => list !== "failed"),
  ])
  const optionsFor = (projectId: string, saved: string | undefined) =>
    repoOptions(builtins, ownTaskFactories(lists[projectId]), saved)
  return { projects, builtins, optionsFor, read, problem, reload: load }
}

export function NewTasksGroup({
  config,
  onChange,
  api,
  factoryApi,
  defaultFactory,
  onDefaultFactory,
}: {
  config: Config
  onChange: SaveSetting
  api?: Api
  factoryApi?: Pick<FactoryBrowserApi, "list">
  defaultFactory?: string
  onDefaultFactory?: (factoryId: string) => void
}) {
  const catalog = useFactoryCatalog(api, factoryApi)
  const globalSaved = defaultFactory ?? config.defaultFactory?.default ?? STANDARD_FACTORY_ID
  const global = useSavedChoice(globalSaved)
  const globalEntry = catalog.builtins.find((entry) => entry.id === global.shown)
  const globalName = globalEntry ? factoryName(globalEntry) : nameOfId(global.shown)
  const globalOptions = pickOptions(repoOptions(catalog.builtins, [], global.shown))
  const chooseGlobal = (next: string) =>
    void global.choose(next, async () => {
      if (onDefaultFactory === undefined)
        return persist(onChange, { defaultFactory: { default: next } })
      onDefaultFactory(next)
      return null
    })
  return (
    <SettingsGroup title="New tasks" testId="general-new-tasks">
      <SettingRow
        icon={<PackageIcon className="size-[15px]" />}
        label="Default for new tasks"
        hint="Starts each new task unless its repository has its own. Automations keep their own schedule."
        testId="default-factory-row"
        below={
          <span className="q-dft-below">
            <span data-testid="standard-defaults-link">
              <a
                className="q-btn sm"
                href={routeHash({ view: "factories", factoryId: STANDARD_FACTORY_ID })}
              >
                <SlidersHorizontalIcon className="size-3.5" aria-hidden="true" />
                Customize Standard defaults
                <ArrowRightIcon className="size-3.5" aria-hidden="true" />
              </a>
            </span>
            {global.error !== null ? (
              <RowProblem text={global.error} testId="default-factory-error" />
            ) : null}
          </span>
        }
      >
        <Pick
          label="Default factory"
          value={global.shown}
          disabled={globalOptions.length <= 1}
          options={globalOptions}
          onChange={chooseGlobal}
        />
      </SettingRow>
      {catalog.problem !== null ? (
        <div className="q-sr">
          <RowProblem
            text={`Could not read your repositories (${catalog.problem}).`}
            testId="default-factory-load-error"
          />
          <button type="button" className="q-btn sm" onClick={catalog.reload}>
            Retry
          </button>
        </div>
      ) : null}
      <RepositoryOverrides
        catalog={catalog}
        overrides={config.defaultFactory?.projects ?? {}}
        globalId={global.shown}
        globalName={globalName}
        onChange={onChange}
      />
    </SettingsGroup>
  )
}
