// The gates of a factory: its one final approval, what it publishes, and what its automations may do.
import { EXT, extensionOf, type Fields, listOf } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"
import { expectParameter } from "./parameter-rules.ts"
import type { FlatStage } from "./tree.ts"

type FlatGate = { name: string; gate: Fields; ext: Fields; stageExt: Fields; where: string }

const gatesOf = ({ stage, path }: FlatStage): FlatGate[] =>
  Object.entries(recordOrEmpty(stage.gates)).flatMap(([name, gate]) =>
    isRecord(gate)
      ? [
          {
            name,
            gate,
            ext: extensionOf(gate),
            stageExt: extensionOf(stage),
            where: `factory.yaml#${path}/gates/${name}`,
          },
        ]
      : [],
  )

function checkFinalApproval({ kind, root, out }: RuleContext, gates: readonly FlatGate[]): void {
  // Nobody is asked in the background: a gate that is there is passed, and none has to be.
  if (kind === "automation" || root.runs === "background") return
  const finals = gates.filter(({ ext }) => ext.final === true)
  if (finals.length !== 1) {
    addDiag(
      out,
      "ql.final-gate",
      "factory.yaml#/blueprint",
      `a ${kind} factory has exactly one final approval, found ${finals.length}`,
    )
  }
  for (const { gate, stageExt, where } of finals) {
    // A review builds nothing, so it has no Verify: its final approval is the last stage's own.
    if (stageExt.surface !== "verify" && kind !== "review") {
      addDiag(out, "ql.final-gate", where, "the final approval sits on the verify surface")
    }
    if (gate.when !== undefined) {
      addDiag(out, "ql.final-gate", where, "the final approval always opens: it takes no `when`")
    }
  }
}

/** A gate the build or Verify could never pass: their own `done` and final review do not open it. */
function checkPlace({ out }: RuleContext, gates: readonly FlatGate[]): void {
  for (const { ext, stageExt, where } of gates) {
    const publishesBuild = stageExt.surface === "build" && ext.kind === "publish"
    const approvesInVerify =
      stageExt.surface === "verify" && ext.kind === "approve" && ext.final !== true
    if (publishesBuild || approvesInVerify)
      addDiag(
        out,
        "ql.gate-place",
        where,
        publishesBuild
          ? "nothing is published from the build: give it a stage of its own after it, with this gate"
          : "Verify asks for the final approval only: give this one a stage of its own before it",
      )
  }
}

function checkPublishGates(
  { root, out }: RuleContext,
  gates: readonly FlatGate[],
  actions: readonly string[],
): void {
  if (actions.some((action) => action.startsWith("pr.")) && !isRecord(root.pr)) {
    addDiag(
      out,
      "ql.publish-gate",
      `factory.yaml#/${EXT}`,
      "a pull request action needs the pr block",
    )
  }
  const pr = recordOrEmpty(root.pr)
  if (actions.includes("pr.merge-own") && pr.merge !== "own-on-request") {
    addDiag(
      out,
      "ql.merge",
      `factory.yaml#/${EXT}/pr`,
      "a merge gate needs pr.merge: own-on-request",
    )
  }
  const creates = recordOrEmpty(pr.create).gate
  if (typeof creates !== "string") return
  const gate = gates.find(({ name }) => name === creates)
  if (gate?.ext.kind !== "publish" || gate.ext.action !== "pr.create") {
    addDiag(
      out,
      "ql.publish-gate",
      `factory.yaml#/${EXT}/pr/create`,
      `${creates} is no publish gate with action pr.create`,
    )
  }
}

function checkAutomationFactory({ model, root, kind, out }: RuleContext): void {
  if (kind !== "automation") return
  if (listOf(recordOrEmpty(root.triggers).from).length > 0) {
    addDiag(
      out,
      "ql.automation",
      `factory.yaml#/${EXT}/triggers`,
      "an automation factory is not started by hand",
    )
  }
  if (Object.keys(model.automations).length === 0) {
    addDiag(out, "ql.automation", "automations/", "an automation factory needs an automation")
  }
}

/** A trigger starts a background factory as a round: one agent alone in each stage, and no Plan. */
function checkRound({ model, root, stages, out }: RuleContext): void {
  if (root.runs !== "background" || Object.keys(model.automations).length === 0) return
  for (const { stage, path } of stages) {
    const { surface = "stage", parallel } = extensionOf(stage)
    const why = !["stage", "checks"].includes(String(surface))
      ? `a trigger cannot start a ${surface} stage`
      : listOf(parallel).length > 0
        ? "a stage a trigger starts hands out no reviews"
        : isRecord(stage.stages)
          ? "a stage a trigger starts holds no stages of its own"
          : null
    if (why !== null) addDiag(out, "ql.round", `factory.yaml#${path}`, why)
  }
}

export function checkGates(context: RuleContext): void {
  const gates = context.stages.flatMap(gatesOf)
  checkFinalApproval(context, gates)
  checkPlace(context, gates)
  for (const { ext, where } of gates) {
    if (isRecord(ext.skipWhen)) expectParameter(context, ext.skipWhen, null, where)
  }
  const actions = gates
    .filter(({ ext }) => ext.kind === "publish")
    .map(({ ext }) => String(ext.action ?? ""))
  checkPublishGates(context, gates, actions)
  checkAutomationFactory(context)
  checkRound(context)
}
