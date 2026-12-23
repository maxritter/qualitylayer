import { expect, test } from "bun:test"
import { engineOverstep } from "../../src/core/factory-runtime/engine-check.ts"
import type { ResolvedFactoryRun, StageAttemptRecord } from "../../src/factory-contracts.ts"

type Gate = StageAttemptRecord["gates"][number]
const gate = (state: Gate["state"], gateId = "final"): Gate => ({
  gateId,
  kind: "approve",
  state,
  revisionDigest: "r1",
})
const attempt = (attemptId: string, gates: Gate[], stageId = "verify") =>
  ({ attemptId, stageId, gates }) as unknown as StageAttemptRecord
const spec = (kind = "task") =>
  ({
    kind,
    blueprint: {
      stages: {
        plan: { gates: { plan: { id: "plan", kind: "approve" } } },
        verify: { gates: { final: { id: "final", kind: "approve", final: true } } },
      },
    },
  }) as unknown as ResolvedFactoryRun["pinnedSpec"]
const pinned = spec()
const run = (
  attempts: StageAttemptRecord[],
  status: ResolvedFactoryRun["status"] = "running",
  pinnedSpec = pinned,
) => ({ status, pinnedSpec, attempts }) as unknown as ResolvedFactoryRun

const approved = attempt("a", [gate("approved")])
const pending = attempt("a", [gate("pending")])

test("an answer that moves the run and decides nothing is saved", () => {
  const next = attempt("b", [gate("pending")])
  expect(engineOverstep(run([pending]), run([{ ...pending, status: "passed" }, next]))).toBeNull()
  expect(engineOverstep(run([approved]), run([approved], "completed"))).toBeNull()
  // A stage's own `skipWhen` settles its gate as the stage begins.
  const plan = attempt("p", [gate("skipped", "plan")], "plan")
  expect(engineOverstep(run([]), run([plan]))).toBeNull()
  const automation = spec("automation")
  expect(
    engineOverstep(run([], "running", automation), run([], "completed", automation)),
  ).toBeNull()
})

test("an approval nobody gave is refused, on an earlier attempt and on a new one", () => {
  expect(engineOverstep(run([pending]), run([approved]))).toContain("changed a decision")
  expect(engineOverstep(run([approved]), run([]))).toContain("changed a decision")
  for (const state of ["approved", "skipped"] as const)
    expect(engineOverstep(run([]), run([attempt("b", [gate(state)])]))).toContain("nobody gave")
  const done = attempt("p", [gate("done", "plan")], "plan")
  expect(engineOverstep(run([]), run([done]))).toContain("nobody gave")
})

test("a run finishes only with the final approval of its latest review", () => {
  const missing = "the final approval is missing"
  expect(engineOverstep(run([pending]), run([pending], "completed"))).toContain(missing)
  expect(engineOverstep(run([]), run([], "completed"))).toContain(missing)
  // An approval from before the build was reopened does not finish it again.
  const again = attempt("b", [gate("pending")])
  const reopened = run([approved, again])
  expect(engineOverstep(reopened, run([approved, again], "completed"))).toContain(missing)
  const bare = attempt("b", [])
  expect(engineOverstep(run([approved]), run([approved, bare], "completed"))).toContain(missing)
})

test("the factory a run was pinned to stays the one it was", () => {
  expect(engineOverstep(run([pending]), run([pending], "running", spec()))).toContain(
    "changed the pinned factory",
  )
})
