// The lines of the blueprint: the spine from stage to stage, the loops back on its left and the
// skips ahead on its right, as SVG paths between the measured boxes.
import { completesRun } from "../../../core/factory-runtime/completable-graph.ts"
import type { FactoryEdgeDef, FactorySpec, FactoryStageDef } from "../../../factory-contracts.ts"
import { approvalSkipped } from "../../new-task-factory.ts"
import { edgePillLabel } from "../factory-helpers.ts"

export type Box = { x: number; y: number; w: number; h: number }
/** The box of a drawn node; null while it is not on the page. */
export type BoxOf = (id: string) => Box | null

export type EdgeSvg = {
  id: string
  d: string
  arrow: string
  kind: "spine" | "loop" | "branch" | "dash"
  active: boolean
  /** `way`: one of several ways in words, whoever ends the stage names one. */
  pill?: {
    x: number
    y: number
    text: string
    kind: "spine" | "loop" | "gate"
    stageId: string
    way?: "down" | "side"
  }
}

type Drawing = { spec: FactorySpec; selectedStageId: string | null; box: BoxOf; width: number }

const CORNER = 10
/** Half the widest words beside the stages, and half the gap between two of them (factory.css). */
const WAY_HALF = 52
const GAP_HALF = 17
const END = "__end__"
/** The node an edge leads to; `end` in the file is the End of the drawing. */
const targetOf = (edge: FactoryEdgeDef) => (edge.stage === "end" ? END : edge.stage)

/** Every line of the blueprint, in the order it is painted. */
export function blueprintEdges(drawing: Drawing): EdgeSvg[] {
  const sequence = ["__start__", ...drawing.spec.blueprint.stageOrder, END]
  return [
    ...triggerEdge(drawing.box),
    ...spineEdges(drawing, sequence),
    ...sideEdges(drawing, sequence),
  ]
}

const touches = (selected: string | null, ...stageIds: string[]): boolean =>
  selected !== null && stageIds.includes(selected)

/** A line without words carries no pill. */
const pillWith = (pill: NonNullable<EdgeSvg["pill"]>) => (pill.text ? { pill } : {})

/** Trigger capsule -> Start dashed arrow. */
function triggerEdge(box: BoxOf): EdgeSvg[] {
  const trigger = box("__trig__")
  const start = box("__start__")
  if (!trigger || !start) return []
  const y = trigger.y + trigger.h / 2
  return [
    {
      id: "trig-start",
      d: `M${trigger.x + trigger.w} ${y} H${start.x - 6}`,
      arrow: `M${start.x - 8} ${y - 4} L${start.x - 1} ${y} L${start.x - 8} ${y + 4} Z`,
      kind: "dash",
      active: false,
    },
  ]
}

/** A stage whose approvals are all on Skip goes on by itself. */
function goesOnAlone(spec: FactorySpec, stage: FactoryStageDef, edge: FactoryEdgeDef): boolean {
  const gates = Object.values(stage.gates)
  return (
    edge.fact === "gate.approved" &&
    gates.length > 0 &&
    gates.every((gate) => approvalSkipped(spec, gate))
  )
}

/** The words on a spine line, and whether they are one of several ways. */
function spinePill(
  spec: FactorySpec,
  [fromId, toId]: readonly [string, string],
): Pick<NonNullable<EdgeSvg["pill"]>, "text" | "kind" | "stageId" | "way"> {
  const stage = spec.blueprint.stages[fromId]
  // The ways into the first stage are the blueprint's own.
  const ways = fromId === "__start__" ? spec.blueprint.start : stage?.to
  const edge = ways?.find((each) => each.stage === toId)
  const spoken = edge && (stage ? !goesOnAlone(spec, stage, edge) : edge.choice)
  return {
    text: spoken ? edgePillLabel(edge) : "",
    kind: edge?.fact === "gate.approved" ? "gate" : "spine",
    stageId: fromId === "__start__" ? toId : fromId,
    ...(edge?.choice ? { way: "down" as const } : {}),
  }
}

/** Whether the factory goes from a stage to the one drawn under it. */
function goesDown({ blueprint }: FactorySpec, fromId: string, toId: string): boolean {
  const stage = blueprint.stages[fromId]
  if (!stage) return true
  return stage.to.some((each) => targetOf(each) === toId) || (toId === END && completesRun(stage))
}

/** Main vertical spine: from a stage to the one drawn under it, where the factory goes that way. */
function spineEdges(
  { spec, selectedStageId, box }: Drawing,
  sequence: readonly string[],
): EdgeSvg[] {
  return sequence.slice(1).flatMap((toId, index) => {
    const fromId = sequence[index] ?? ""
    const from = box(fromId)
    const to = box(toId)
    if (!from || !to || !goesDown(spec, fromId, toId)) return []
    const x = from.x + from.w / 2
    return [
      {
        id: `spine-${fromId}-${toId}`,
        d: `M${x} ${from.y + from.h} V${to.y - 6}`,
        arrow: `M${x - 4} ${to.y - 8} L${x} ${to.y - 1} L${x + 4} ${to.y - 8} Z`,
        kind: "spine",
        active: touches(selectedStageId, fromId, toId),
        ...pillWith({
          x,
          y: Math.round((from.y + from.h + to.y) / 2),
          ...spinePill(spec, [fromId, toId]),
        }),
      },
    ]
  })
}

/** Left-side amber dashed loop-back edges and right-side branch skips, each in a lane of its own. */
function sideEdges({ spec, selectedStageId, box, width }: Drawing, sequence: readonly string[]) {
  const built: EdgeSvg[] = []
  let selfLane = 0
  let leftLane = 0
  let rightLane = 0
  for (const { stageId, edge } of edgesInOrder(spec)) {
    const from = box(stageId)
    const target = targetOf(edge)
    const to = box(target)
    const steps = sequence.indexOf(target) - sequence.indexOf(stageId)
    if (!sequence.includes(target) || !from || !to) continue
    const side: Side = {
      stageId,
      target,
      from,
      to,
      text: edgePillLabel(edge),
      active: touches(selectedStageId, stageId, edge.stage),
      ...(edge.choice ? { way: "side" as const } : {}),
    }
    if (steps === 0) built.push(selfLoop(side, selfLane++))
    if (steps < 0) built.push(loopBack(side, leftLane++))
    if (steps > 1) built.push(branchAhead(side, rightLane++, width))
  }
  return built
}

const edgesInOrder = ({ blueprint }: FactorySpec): { stageId: string; edge: FactoryEdgeDef }[] => [
  ...blueprint.start.filter(({ choice }) => choice).map((edge) => ({ stageId: "__start__", edge })),
  ...blueprint.stageOrder.flatMap((stageId) =>
    (blueprint.stages[stageId]?.to ?? []).map((edge) => ({ stageId, edge })),
  ),
]

type Side = {
  stageId: string
  target: string
  from: Box
  to: Box
  text: string
  active: boolean
  way?: "side"
}

/** A line out of the left side of one box, up a lane, and into the left side of another. */
function leftRoute(
  { stageId, target, from, to, text, active }: Side,
  route: { lane: number; x: number; startY: number; endY: number; pillY: number },
): EdgeSvg {
  const { lane, x, startY, endY, pillY } = route
  const r = CORNER
  return {
    id: `loop-${stageId}-${target}-${lane}`,
    d: `M${from.x} ${startY} H${x + r} Q${x} ${startY} ${x} ${startY - r} V${endY + r} Q${x} ${endY} ${x + r} ${endY} H${to.x - 6}`,
    arrow: `M${to.x - 8} ${endY - 4} L${to.x - 1} ${endY} L${to.x - 8} ${endY + 4} Z`,
    kind: "loop",
    active,
    ...pillWith({ x: Math.max(158, x - 8), y: Math.round(pillY), text, kind: "loop", stageId }),
  }
}

function selfLoop(side: Side, lane: number): EdgeSvg {
  const { from } = side
  const startY = from.y + from.h - 14
  const endY = from.y + 16
  return leftRoute(side, { lane, x: from.x - 28, startY, endY, pillY: (startY + endY) / 2 })
}

function loopBack(side: Side, lane: number): EdgeSvg {
  const { from, to } = side
  const startY = from.y + from.h / 2
  return leftRoute(side, {
    lane,
    x: Math.max(154, from.x - 36 - lane * 24),
    startY,
    endY: to.y + to.h / 2 + lane * 8,
    pillY: startY - 14,
  })
}

function branchAhead(side: Side, lane: number, width: number): EdgeSvg {
  const { stageId, target, from, to, text, active, way } = side
  const r = CORNER
  const x = from.x + from.w + 46 + lane * 44
  const startY = from.y + from.h / 2
  const endY = to.y + to.h / 2
  const right = to.x + to.w
  // Where the words of a way would leave the drawing, they stand in the gap under its stage.
  const tight = way !== undefined && x + WAY_HALF > width
  return {
    id: `branch-${stageId}-${target}-${lane}`,
    d: `M${from.x + from.w} ${startY} H${x - r} Q${x} ${startY} ${x} ${startY + r} V${endY - r} Q${x} ${endY} ${x - r} ${endY} H${right + 6}`,
    arrow: `M${right + 8} ${endY - 4} L${right + 1} ${endY} L${right + 8} ${endY + 4} Z`,
    kind: "branch",
    active,
    ...pillWith({
      x: tight ? width - WAY_HALF : x,
      y: tight ? from.y + from.h + GAP_HALF : Math.round((startY + endY) / 2),
      text,
      kind: "spine",
      // A skip from Start is picked by the stage it leads to.
      stageId: stageId === "__start__" ? target : stageId,
      ...(way ? { way } : {}),
    }),
  }
}
