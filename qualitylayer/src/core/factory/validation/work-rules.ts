// The suites, reviews and pull request policy of a factory: what they name exists, and what they
// bring as components.
import type { ComponentRef } from "../../../factory-contracts.ts"
import { ownValue } from "../../own-value.ts"
import { EXT, type Fields, isText, listOf } from "../document-values.ts"
import { didYouMean } from "../near-name.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"
import { expectIfParameter } from "./parameter-rules.ts"

const MODES: readonly unknown[] = ["off", "auto", "always"]
const BOOLEANS: readonly unknown[] = [true, false]
const ROLES: readonly unknown[] = ["ql/planner", "ql/builder", "ql/reviewer", "ql/fast"]
const PR_MODES: readonly unknown[] = ["draft", "ready"]

/** The suites a list names that the factory does not declare. */
export function checkSuiteRefs({ suites, out }: RuleContext, ids: unknown, where: string): void {
  for (const id of listOf(ids).filter(isText))
    if (!ownValue(suites, id))
      addDiag(out, "ql.suite-ref", where, `no suite ${id}.${didYouMean(id, Object.keys(suites))}`)
}

export function checkReviewRefs({ reviews, out }: RuleContext, ids: unknown, where: string): void {
  for (const id of listOf(ids).filter(isText))
    if (!ownValue(reviews, id))
      addDiag(
        out,
        "ql.review-ref",
        where,
        `no review ${id}.${didYouMean(id, Object.keys(reviews))}`,
      )
}

const withParamsOf = (raw: Fields) => (isRecord(raw.with) ? { withParams: raw.with } : {})

function checkStep(context: RuleContext, step: Fields, where: string): void {
  expectIfParameter(context, step.mode, MODES, where)
  expectIfParameter(context, step.enabled, BOOLEANS, where)
  if (typeof step.component !== "string") return
  context.componentSites.push({
    ref: step.component as ComponentRef,
    expectedKinds: ["check"],
    where,
    ...withParamsOf(step),
    ...(step.onSlice === true ? { requireOnSlice: true } : {}),
  })
}

export function checkSuites(context: RuleContext): void {
  for (const [id, suite] of Object.entries(context.suites)) {
    const stage = ownValue(context.model.parts.suites, id)
    const place = stage
      ? `blueprint/stages/${stage}/${EXT}/checks`
      : `${EXT}/checks/suites/${id}/steps`
    for (const [at, step] of listOf(recordOrEmpty(suite).steps).entries()) {
      const where = `factory.yaml#/${place}/${at}`
      if (isRecord(step)) checkStep(context, step, where)
    }
  }
}

function checkReviewWorker(
  { model, foreman, out }: RuleContext,
  { worker }: Fields,
  where: string,
): void {
  if (typeof worker !== "string") return
  if (!ownValue(model.workers, worker)) {
    const meant = didYouMean(worker, Object.keys(model.workers))
    addDiag(out, "ql.review-worker", where, `no workers/${worker}/worker.md.${meant}`)
  } else if (worker === foreman) {
    addDiag(out, "ql.review-worker", where, "the worker that builds the change cannot review it")
  }
}

function checkReview(context: RuleContext, review: Fields, where: string): void {
  expectIfParameter(context, review.mode, MODES, where)
  expectIfParameter(context, review.uses, ROLES, where)
  checkReviewWorker(context, review, where)
  const { file } = recordOrEmpty(review.brief)
  if (typeof file === "string" && !context.model.has(file)) {
    addDiag(context.out, "ql.brief-file", where, `${file} is not a file inside the factory root`)
  }
  if (typeof review.component !== "string") return
  context.componentSites.push({
    ref: review.component as ComponentRef,
    expectedKinds: ["review", "check"],
    where,
  })
}

export function checkReviews(context: RuleContext): void {
  for (const [id, review] of Object.entries(context.reviews)) {
    if (isRecord(review)) checkReview(context, review, `factory.yaml#/${EXT}/reviews/${id}`)
  }
}

export function checkPullRequest(context: RuleContext): void {
  const pr = recordOrEmpty(context.root.pr)
  const where = `factory.yaml#/${EXT}/pr`
  expectIfParameter(context, recordOrEmpty(pr.watch).mode, BOOLEANS, `${where}/watch`)
  expectIfParameter(context, pr.mode, PR_MODES, `${where}/mode`)
}
