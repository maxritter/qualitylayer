// `checks`, `reviewed_by` and `rounds` on a stage are the short way to write a check stage, a review
// stage and the ways between them. They become those stages as the factory is read, so the engine, the
// records and the drawing know only one way to check and review.

import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { EXT, extensionOf, type Fields, isText, listOf } from "./document-values.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"
import {
  addSuite,
  type ShortFactory as Factory,
  freeName,
  type StageParts,
} from "./stage-checks.ts"
import { runsAlone, stagesIn } from "./stage-surfaces.ts"
import { addDiag } from "./validation/diagnostics.ts"

/** In a background factory nobody is there to end a loop, so each has a limit of its own. */
const ALONE = { checks: 3, reviews: 2 }

const SHORT_KEYS = ["checks", "reviewed_by", "rounds"]

/** Whether any stage uses the short form. */
export const hasShorthand = (doc: Fields): boolean =>
  Object.values(stagesIn(doc)).some((stage) =>
    SHORT_KEYS.some((key) => extensionOf(stage)[key] !== undefined),
  )

/** The one stage a stage leads to, or null when the way on has to be decided. */
function onlyWay(to: unknown): string | null {
  if (isText(to)) return to
  const [edge, ...others] = listOf(to)
  const { stage } = recordOrEmpty(edge)
  return others.length === 0 && isText(stage) && extensionOf(edge).fact === undefined ? stage : null
}

const way = (stage: string, when: string, fact: string): Fields => ({
  stage,
  when,
  [EXT]: { fact },
})

type Child = { name: string; fields: Fields; ext: Fields; rounds: number | undefined }

/** One of the stages a short key stands for; the folder's own `stages/<name>.md` replaces its words. */
function childStage(factory: Factory, key: string, { name, fields, ext, rounds }: Child): Fields {
  const parent = recordOrEmpty(stagesIn(factory.doc)[key])
  const { when } = extensionOf(parent)
  const file = `stages/${name}.md`
  factory.parts.stages[name] = key
  return {
    worker: parent.worker,
    ...fields,
    ...(Object.hasOwn(factory.files, file) ? { prompt: { file } } : {}),
    [EXT]: {
      ...ext,
      ...(when === undefined ? {} : { when }),
      ...(rounds === undefined ? {} : { loop: { maxRounds: rounds, onBlocked: "ask" } }),
    },
  }
}

/** Plan and Verify run their checks and reviews themselves: there the short keys are other names for them. */
function onItself(factory: Factory, key: string, ext: Fields, where: string): void {
  const { checks, reviewed_by: reviewers, rounds } = ext
  if (checks !== undefined) {
    if (ext.surface === "plan")
      addDiag(
        factory.out,
        "ql.short-form",
        where,
        "a Plan has no code yet: put `checks` on a later stage",
      )
    else if (ext.suite === undefined) ext.suite = addSuite(factory, key, listOf(checks))
    else
      addDiag(
        factory.out,
        "ql.short-form",
        where,
        "`checks` and `suite` name its checks twice: keep one",
      )
  }
  if (reviewers !== undefined)
    ext.parallel = [...new Set([...listOf(ext.parallel), ...listOf(reviewers)])]
  if (rounds !== undefined) ext.loop = { ...recordOrEmpty(ext.loop), maxRounds: rounds }
}

/** Why a stage cannot have checks and reviews of its own, or null. */
function problemOf(stage: Fields, ext: Fields): string | null {
  if (ext.checks === undefined && ext.reviewed_by === undefined)
    return "`rounds` counts how often checks or reviews send a stage back: add `checks` or `reviewed_by`"
  if (ext.suite !== undefined) return "`checks` takes the place of `suite`: keep one of them"
  if (isRecord(stage.gates))
    return "an approval comes after the checks and reviews: give it a stage of its own after this one"
  if (onlyWay(stage.to) === null)
    return "a stage with `checks` or `reviewed_by` leads to one stage: give the choice a stage of its own after it"
  return null
}

function expandStage(factory: Factory, key: string, stages: Fields): Fields {
  const stage = recordOrEmpty(stages[key])
  const ext = extensionOf(stage)
  const where = `factory.yaml#/blueprint/stages/${key}/${EXT}`
  if (ext.surface !== "stage" && ext.surface !== "build") {
    onItself(factory, key, ext, where)
    return { [key]: stage }
  }
  const problem = problemOf(stage, ext)
  if (problem !== null) {
    addDiag(factory.out, "ql.short-form", where, problem)
    return { [key]: stage }
  }
  const { checks, reviewed_by: reviewers } = ext
  const own = (alone: number) =>
    typeof ext.rounds === "number" ? ext.rounds : factory.background ? alone : undefined
  const next = onlyWay(stage.to) ?? "end"
  const named = (name: string) =>
    freeName(factory, stages, { name, other: `${key}-${name}`, stage: key, kind: "stage" })
  const review = reviewers === undefined ? undefined : named("review")
  const check = checks === undefined ? undefined : named("checks")
  if (review === null || check === null) return { [key]: stage }
  const made: Fields = { [key]: { ...stage, to: check ?? review } }
  if (check !== undefined)
    made[check] = childStage(factory, key, {
      name: check,
      rounds: own(ALONE.checks),
      fields: {
        displayName: "Checks",
        prompt:
          "QualityLayer runs the checks. A red one sends the change back: fix the cause, never the check.",
        outputs: "The project's checks on the change.",
        to: [
          way(key, "A check failed.", "suite.failed"),
          way(review ?? next, "Every check passed.", "suite.passed"),
        ],
      },
      ext: { surface: "checks", suite: addSuite(factory, key, listOf(checks)), memory: "off" },
    })
  if (review !== undefined)
    made[review] = childStage(factory, key, {
      name: review,
      rounds: own(ALONE.reviews),
      fields: {
        displayName: "Fresh Review",
        prompt:
          "Hand the change to its reviewer. A critical or high finding goes back to the change; note the others for the person.",
        outputs: "Verified findings with file, line and severity.",
        to: [
          way(key, "A finding has to be fixed.", "reviews.blocking"),
          way(next, "Nothing has to be fixed.", "reviews.clear"),
        ],
      },
      ext: { surface: "reviews", parallel: reviewers, memory: "read-only" },
    })
  return made
}

/** The document with every stage written out, and which stage each added one is a part of. */
export function expandStages(
  source: Fields,
  files: Readonly<Record<string, unknown>>,
  out: FactoryDiagnostic[],
): { doc: Fields; parts: StageParts } {
  const doc = structuredClone(source)
  const root = doc[EXT]
  const blueprint = doc.blueprint
  const parts: StageParts = { stages: {}, suites: {} }
  if (!isRecord(root) || !isRecord(blueprint) || !isRecord(blueprint.stages)) return { doc, parts }
  const background = runsAlone(root)
  const factory: Factory = { doc, root, background, files, parts, out }
  for (const key of Object.keys(blueprint.stages)) {
    const ext = extensionOf(stagesIn(doc)[key])
    if (!SHORT_KEYS.some((short) => ext[short] !== undefined)) continue
    const stages = stagesIn(doc)
    const made = expandStage(factory, key, stages)
    for (const short of SHORT_KEYS) delete ext[short]
    blueprint.stages = Object.fromEntries(
      Object.entries(stages).flatMap((entry) =>
        entry[0] === key ? Object.entries(made) : [entry],
      ),
    )
  }
  return { doc, parts }
}
