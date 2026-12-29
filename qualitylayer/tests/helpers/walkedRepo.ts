// A scripted agent's walk, paid for once per file and restored by copy for each test that starts
// from one of its stops. A test that only reads the state of the three steps (a record, a reply, the
// App's view of the task) does not need a walk of its own through the binary, and a test that
// changes it gets its own copy. A walk is a ladder: the rungs below the one asked for are walked
// through once and kept, and a rung is reached from the nearest one below it, as a new session picks
// the open task up with a bare `next`. The copy comes back at the same path, because a repository's
// id is a hash of its path. Options that only act after a rung (the judge's verdicts, the gate's
// answers) go to `derive` or `carryOn`, so those tests start from the rung instead of from the start.

import { afterAll } from "bun:test"
import { cpSync, existsSync, rmSync } from "node:fs"
import { processesInAsync } from "../../scripts/test-reaper.ts"
import { pidAlive } from "../../src/core/self.ts"
import { lockFile, readLockFile, startCockpit } from "./cockpit.ts"
import {
  type AgentTrace,
  type Label,
  runAgent,
  type ScriptedAgentOptions,
} from "./scriptedAgent.ts"
import {
  removeOwnedFixtureDirectory,
  type TmpRepo,
  type TmpRepoOptions,
  tmpRepo,
} from "./tmpRepo.ts"

/** The places a scripted walk can be left at, from the start of the task to its end. */
export type Rung = Exclude<Label, "plan-written">

const ORDER: Rung[] = ["plan", "implement", "verify", "final", "shipped"]

export type Walked = { repo: TmpRepo; trace: AgentTrace }

type Kept = { copy: string; env: Record<string, string>; trace: AgentTrace }

/** End the Cockpit a test's approvals started, so the folder is quiet before it is copied or removed. */
export async function stopCockpitOf(repo: TmpRepo): Promise<void> {
  const lock = await readLockFile(repo)
  if (lock !== null && pidAlive(lock.pid)) await (await startCockpit(repo)).kill()
  rmSync(lockFile(repo), { force: true })
}

/** The fixture is copied only when nothing runs in it. */
async function quiet(repo: TmpRepo): Promise<void> {
  await stopCockpitOf(repo)
  const left = await processesInAsync(repo.root)
  if (left.length > 0)
    throw new Error(`the walk left processes running: ${left.map((p) => p.command).join(", ")}`)
}

/**
 * Carry a walked task on, as a new session picking the open task up with a bare `next`; the trace
 * returned holds the steps of the walk before and of this one, so what a test reads of the whole
 * flow is what it would read after one uninterrupted walk.
 */
export async function carryOn(
  repo: TmpRepo,
  earlier: AgentTrace,
  options: ScriptedAgentOptions = {},
): Promise<AgentTrace> {
  const joined = (rest: AgentTrace): AgentTrace => {
    const phases = [...earlier.phases]
    for (const phase of rest.phases) if (phases[phases.length - 1] !== phase) phases.push(phase)
    return {
      // The bare `next` that opens this walk only reads the reply the earlier walk ended at, which
      // is already the last of its steps.
      steps: [...earlier.steps, ...rest.steps.slice(1)],
      taskSlug: rest.taskSlug || earlier.taskSlug,
      final: rest.final,
      phases,
    }
  }
  const { onLabel } = options
  return joined(
    await runAgent(repo, "", {
      ...options,
      // What a stop hook sees is the whole flow so far, as after one uninterrupted walk.
      ...(onLabel !== undefined
        ? { onLabel: (label: Label, partial: AgentTrace) => onLabel(label, joined(partial)) }
        : {}),
    }),
  )
}

export type LadderOptions = {
  /** The task the scripted agent starts. */
  problem?: string
  /** What shapes the task before the rung: its type, Plan, overrides. */
  options?: ScriptedAgentOptions
  /** Prepares the fresh repository before the walk: a config file, a stand-in on PATH. */
  setup?: (repo: TmpRepo) => Promise<void>
  repo?: TmpRepoOptions
  /** The rungs this file starts tests from; the walk keeps each one it passes on the way up. */
  rungs: Rung[]
}

export type Ladder = {
  /** The repository at `rung` and the trace of the walk there. The caller cleans it up. */
  at(rung: Rung): Promise<Walked>
  /**
   * The state `name` reaches when the task is carried on from `rung` with `options`, kept like a
   * rung: the walk after the rung is paid for once, however many tests start from its end.
   */
  derive(name: string, from: Rung | string, options: ScriptedAgentOptions): Promise<Walked>
}

/**
 * A walk shared by the tests of a file: the first `at` walks and keeps a copy of every rung it
 * passes; a later one, once the earlier test has cleaned up, restores a copy. Two walks that differ
 * in problem, options or setup are two ladders.
 */
export function ladder(config: LadderOptions): Ladder {
  const problem = config.problem ?? "add a --version flag"
  const wanted = ORDER.filter((rung) => config.rungs.includes(rung))
  // Only a change somebody reads stands at `verify`.
  const read = config.rungs.includes("verify") ? { verify: [] } : {}
  const options: ScriptedAgentOptions = { ...read, ...config.options }
  const kept = new Map<string, Kept>()
  let repo: TmpRepo | undefined
  let busy = false

  // The copies, and a restored folder its user did not clean up, go with the file that made them.
  afterAll(() => {
    for (const { copy } of kept.values()) rmSync(copy, { recursive: true, force: true })
    kept.clear()
    if (repo !== undefined && busy) rmSync(repo.root, { recursive: true, force: true })
    busy = false
  })

  function restore(name: string): Walked {
    const saved = kept.get(name)
    if (saved === undefined || repo === undefined) throw new Error(`no copy of the ${name} rung`)
    // A stand-in the last test left running can still hold a file here for a moment (Windows says
    // EBUSY, and in CI it did): the folder is removed the way a fixture's cleanup removes it.
    if (existsSync(repo.root)) removeOwnedFixtureDirectory(repo.root)
    cpSync(saved.copy, repo.root, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    })
    // The environment too: an earlier test may have pointed it elsewhere.
    for (const key of Object.keys(repo.env)) delete repo.env[key]
    Object.assign(repo.env, saved.env)
    return { repo, trace: structuredClone(saved.trace) }
  }

  async function keep(name: string, at: Walked): Promise<void> {
    // A walk that a refused command ended is no state to start tests from.
    const { final } = at.trace
    if (final.json.ok !== true && final.json.left !== true)
      throw new Error(`the scripted walk to ${name} stopped: ${final.stdout.slice(0, 600)}`)
    await quiet(at.repo)
    const copy = `${at.repo.root}.rung-${name}`
    cpSync(at.repo.root, copy, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    })
    kept.set(name, { copy, env: { ...at.repo.env }, trace: structuredClone(at.trace) })
  }

  /** Cleaning up frees the ladder for the next test: the folder goes, the copies stay. */
  function release(used: TmpRepo): void {
    const cleanup = used.cleanup
    used.cleanup = () => {
      used.cleanup = cleanup
      cleanup()
      busy = false
    }
  }

  async function at(target: Rung): Promise<Walked> {
    if (busy) throw new Error("the ladder's repository is in use: clean it up before the next test")
    if (kept.has(target)) {
      const restored = restore(target)
      busy = true
      release(restored.repo)
      return restored
    }
    const below = ORDER.slice(0, ORDER.indexOf(target))
    const start = [...below].reverse().find((r) => kept.has(r))
    let current: Walked | undefined
    busy = true
    try {
      // One walk to the target keeps a copy at every wanted rung it passes, as the walk stands
      // there, so no rung costs a stop and a resume.
      const onLabel = async (label: Label, partial: AgentTrace): Promise<void> => {
        const rung = ORDER.find((each) => each === label)
        if (rung === undefined || kept.has(rung) || current === undefined) return
        if (
          rung !== target &&
          !(wanted.includes(rung) && ORDER.indexOf(rung) < ORDER.indexOf(target))
        )
          return
        await keep(rung, { repo: current.repo, trace: partial })
      }
      let trace: AgentTrace
      if (start !== undefined) {
        current = restore(start)
        trace = await carryOn(current.repo, current.trace, {
          ...options,
          ...{ build: true, stopAt: target },
          onLabel,
        })
      } else {
        repo = await tmpRepo(config.repo)
        current = { repo, trace: undefined as unknown as AgentTrace }
        await config.setup?.(repo)
        trace = await runAgent(repo, problem, { ...options, build: true, stopAt: target, onLabel })
      }
      current = { repo: current.repo, trace }
      // A walk that did not stand at the target is no state to start tests from: `keep` says why.
      if (!kept.has(target)) await keep(target, current)
    } catch (cause) {
      busy = false
      current?.repo.cleanup()
      throw cause
    }
    release(current.repo)
    return { repo: current.repo, trace: structuredClone(current.trace) }
  }

  async function derive(
    name: string,
    from: Rung | string,
    more: ScriptedAgentOptions,
  ): Promise<Walked> {
    if (busy) throw new Error("the ladder's repository is in use: clean it up before the next test")
    if (kept.has(name)) {
      const restored = restore(name)
      busy = true
      release(restored.repo)
      return restored
    }
    let base: Walked
    if (kept.has(from)) {
      base = restore(from)
      busy = true
      release(base.repo)
    } else base = await at(from as Rung)
    try {
      const trace = await carryOn(base.repo, base.trace, { ...options, ...more })
      await keep(name, { repo: base.repo, trace })
      return { repo: base.repo, trace: structuredClone(trace) }
    } catch (cause) {
      base.repo.cleanup()
      throw cause
    }
  }

  return { at, derive }
}
