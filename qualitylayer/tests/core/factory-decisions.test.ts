// The decisions of the person that a factory's run refuses: made on a gate, a change or a tree that is not
// the one there now.

import { expect, test } from "bun:test"
import { settleDecision } from "../../src/core/factory-runtime/decisions.ts"
import type { ReducerEvent } from "../../src/core/factory-runtime/reducer.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"

type Decided = Extract<ReducerEvent, { type: "gate.decided" }>
const candidate = { combinedDigest: "tree-now", headSha: "head-now" }

/** A run whose change waits in Verify, its final approval in `state`. */
const run = (state: "pending" | "approved") =>
  ({
    ...{ runId: "run", revision: 7, status: "waiting-human" },
    ...{ executingStageId: "verify", executingAttemptId: "a" },
    pinnedSpec: {
      blueprint: {
        stages: {
          verify: {
            gates: {
              final: { id: "final", kind: "approve", final: true },
              pr: { id: "pr", kind: "publish" },
            },
          },
        },
      },
    },
    attempts: [
      {
        ...{ attemptId: "a", stageId: "verify", status: "waiting-human", candidate },
        gates: [
          { gateId: "final", kind: "approve", state, revisionDigest: "r1" },
          { gateId: "pr", kind: "publish", state: "pending", revisionDigest: "r1" },
        ],
      },
    ],
  }) as unknown as ResolvedFactoryRun

const decide = (key: Partial<Decided["gateKey"]>) =>
  settleDecision(
    run("pending"),
    {
      ...{ type: "gate.decided", decision: "approved", decidedBy: "app" },
      gateKey: {
        ...{ runId: "run", attemptId: "a", gateId: "final" },
        ...{ revisionDigest: "r1", candidateDigest: "tree-now" },
        ...key,
      },
    },
    1,
  )
const publish = (approvedHeadDigest: string) =>
  settleDecision(
    run("approved"),
    {
      ...{ type: "publish.confirm", attemptId: "a", gateId: "pr", outcome: "done" },
      ...{ decidedBy: "app", approvedHeadDigest },
    },
    1,
  )
const conflict = { ok: false, code: "conflict", currentRevision: 7 }

test("an approval of an earlier opening of the gate, or of another change, is a conflict", () => {
  expect(decide({}).ok).toBe(true)
  expect(decide({ revisionDigest: "r0" })).toMatchObject(conflict)
  expect(decide({ candidateDigest: "tree-before" })).toMatchObject(conflict)
})

test("a tree that moved after the approval is not published", () => {
  expect(publish("tree-before")).toMatchObject(conflict)
  expect(publish("tree-now").ok).toBe(true)
  expect(publish("head-now").ok).toBe(true)
})
