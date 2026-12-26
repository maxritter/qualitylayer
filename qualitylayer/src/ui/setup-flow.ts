import { useCallback, useEffect, useRef, useState } from "react"
import type { NativeAgent } from "../core/agents/ids.ts"
import { useQuery } from "./hooks.ts"
import type { SettleProject } from "./machines/useProjectPath.ts"
import type { ProjectTarget } from "./ProjectPicker.tsx"
import type { SetupPageApi } from "./Setup.tsx"
import { addCheckedProjects } from "./SetupProjects.tsx"
import { problemOf, runGuidedStart, runSetupFinish } from "./setup-finish.ts"
import { canStartGuidedTask, deriveSetupFlags } from "./setup-flags.ts"
import { useLimitedApi, useMachineHealthApi } from "./setup-page-api.ts"
import { type ProblemView, words } from "./setup-parts.tsx"
import type { SetupProgress } from "./setup-progress.ts"
import { useFoundProjects } from "./use-found-projects.ts"

export { MILESTONES, progressShare, type SetupProgress } from "./setup-progress.ts"

/** Whether agents run without permission prompts, or keep their own. */
export type SetupPrompts = "own" | "bypass"

function useSetupIdentityName(api: SetupPageApi) {
  const identity = useQuery(() => api.identity?.() ?? Promise.resolve(null), [api])
  const [name, setName] = useState("")
  const nameDirty = useRef(false)
  const savedName = useRef("")
  useEffect(() => {
    if (nameDirty.current || identity.data == null) return
    const next = (identity.data.name ?? "").trim()
    setName(next)
    savedName.current = next
  }, [identity.data])
  return { name, setName, nameDirty, savedName }
}

const ASKS_FOR_A_TRIAL = new Set(["missing", "validation_required", "trial_expired"])

function useSetupActivation(opts: {
  api: SetupPageApi
  licenceState: string | undefined
  reload: () => void
  setWorking: (w: "licence" | "open" | null) => void
  setLicenceError: (e: string | null) => void
}) {
  const trialTried = useRef(false)
  const activate = async (key: string) => {
    opts.setWorking("licence")
    opts.setLicenceError(null)
    try {
      await opts.api.licence(key)
    } catch (cause) {
      opts.setLicenceError(words(cause))
    } finally {
      opts.reload()
      opts.setWorking(null)
    }
  }
  const latest = useRef(activate)
  latest.current = activate
  // Once per page, when the licence is first seen missing. A trial that ended may be one of an earlier
  // version: version 16 gives every computer a new one.
  useEffect(() => {
    const licence = opts.licenceState
    if (licence === undefined || !ASKS_FOR_A_TRIAL.has(licence) || trialTried.current) return
    trialTried.current = true
    void latest.current("")
  }, [opts.licenceState])
  return activate
}

/** Progress and problems belong to this visit of Setup: leaving it (or arriving again) clears them. */
function useClearedOnLeave(clear: () => void) {
  const latest = useRef(clear)
  latest.current = clear
  useEffect(() => {
    const away = () => {
      if (!window.location.hash.startsWith("#/setup")) latest.current()
    }
    window.addEventListener("hashchange", away)
    return () => {
      window.removeEventListener("hashchange", away)
      latest.current()
    }
  }, [])
}

/** Runs one thing at a time behind Open, and keeps what stopped it. */
function useGuardedRun(setWorking: (working: "open" | null) => void) {
  const opening = useRef(false)
  const [problem, setProblem] = useState<ProblemView | null>(null)
  const runGuarded = async (task: () => Promise<void>, fallback: string) => {
    if (opening.current) return
    opening.current = true
    setWorking("open")
    setProblem(null)
    try {
      await task()
    } catch (cause) {
      setProblem(problemOf(cause, fallback))
    } finally {
      opening.current = false
      setWorking(null)
    }
  }
  return { problem, setProblem, runGuarded }
}

/** Adds the projects ticked in the list, and the one typed in the path field when it is not among them. */
async function addChosen(
  api: SetupPageApi,
  found: ReturnType<typeof useFoundProjects>,
  typed: string | null,
) {
  if (found.chosen.size > 0) await addCheckedProjects(found)
  if (typed !== null && !found.chosen.has(typed)) await api.chooseProjectFolder?.(typed)
}

export function useSetupFlow(
  api: SetupPageApi,
  onDone: () => void,
  onStartTask?: (target: ProjectTarget, agent: NativeAgent) => void,
) {
  const { pageApi, limited } = useLimitedApi(api)
  const read = useQuery(() => api.state(), [])
  const state = read.data
  const machine = useQuery(() => api.agentSetup?.() ?? Promise.resolve(null), [api])
  const machineHealth = useMachineHealthApi(pageApi)
  const [readyAgent, setReadyAgent] = useState<NativeAgent | null>(null)
  // Whether an agent shown in the Agents step is installed, as that step read it (null: not told).
  const [shownInstalled, setShownInstalled] = useState<boolean | null>(null)
  const onReadiness = useCallback(
    (readiness: { installed: boolean }) => setShownInstalled(readiness.installed),
    [],
  )
  const [projectPath, setProjectPath] = useState("")
  const settleProject = useRef<SettleProject | null>(null)
  const [prompts, setPrompts] = useState<SetupPrompts>("bypass")
  // A page that may not change run settings cannot answer for the person.
  const asksPrompts = state?.asksPermissions === true && !limited
  const [terminalRoot, setTerminalRoot] = useState<HTMLDivElement | null>(null)
  const { name, setName, nameDirty, savedName } = useSetupIdentityName(api)
  const [working, setWorking] = useState<"licence" | "open" | null>(null)
  const [licenceError, setLicenceError] = useState<string | null>(null)
  const { problem, setProblem, runGuarded } = useGuardedRun(setWorking)
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  useClearedOnLeave(() => {
    setProgress(null)
    setProblem(null)
  })
  const activate = useSetupActivation({
    api,
    licenceState: state?.licence.state,
    reload: read.reload,
    setWorking,
    setLicenceError,
  })
  const flags = deriveSetupFlags({
    state,
    machine: machine.data,
    machineHealth,
    readyAgent,
    shownInstalled,
    working,
  })
  const { licensed, installed, canInstall, canOpen } = flags
  const found = useFoundProjects(pageApi, state != null)
  const guidedStartable = canStartGuidedTask({
    onStartTask,
    readyAgent,
    licensed,
    projectPath,
    working,
    api,
  })

  const answers = { api, name, nameDirty, savedName, prompts: asksPrompts ? prompts : null }
  /** Install what is missing, then go on: a first task needs the command line and skills as Open does. */
  const finishThen = (next: () => Promise<void>, install = !installed && canInstall) =>
    runSetupFinish({
      ...answers,
      install,
      reload: read.reload,
      setProgress,
      leave: next,
    })

  const open = async () => {
    if (!canOpen) return
    await runGuarded(async () => {
      // Looked at before the install: a wrong folder stays on screen, where the field says why.
      const project = (await settleProject.current?.()) ?? { checkout: null }
      if (project === "bad") return
      await finishThen(async () => {
        await addChosen(api, found, project.checkout)
        onDone()
      })
    }, "Setup couldn’t finish")
  }

  const missing = !installed && canInstall && state?.app.placed !== true
  const startTask = async () => {
    if (!guidedStartable || !readyAgent || !onStartTask) return
    await runGuarded(
      () =>
        finishThen(() => runGuidedStart({ api, projectPath, readyAgent, onStartTask }), missing),
      missing ? "Setup couldn’t finish" : "That folder couldn’t be opened",
    )
  }

  /** Read Setup again: after fixing what blocked the install, or after it could not be read. */
  const recheck = () => {
    setProblem(null)
    read.reload()
  }

  return {
    read,
    state,
    machine,
    machineHealth,
    pageApi,
    limited,
    readyAgent,
    setReadyAgent,
    onReadiness,
    projectPath,
    setProjectPath,
    settleProject,
    terminalRoot,
    setTerminalRoot,
    name,
    setName,
    nameDirty,
    working,
    licenceError,
    problem,
    progress,
    ...flags,
    found,
    guidedStartable,
    activate,
    asksPrompts,
    prompts,
    setPrompts,
    open,
    startTask,
    recheck,
  }
}
