// Verification findings, proof rows, security check status, and walkthrough readers for pageState.

import type { Ctx } from "../../ctx.ts"
import { proofOf } from "../acceptance.ts"
import type { Attestation } from "../attestations.ts"
import type { BuildLog, Verdict } from "../docs/build-log.ts"
import { withoutExemptNotes } from "../exempt-notes.ts"
import { scopeWalkthrough, sliceFilesOf, workflowChanges } from "../git/workflow-changes.ts"
import { parseQualityPass, readQualityLog } from "../polish.ts"
import { roundVerdicts as verdictsOfRound } from "../recheck.ts"
import { readWalkthrough, type Walkthrough } from "../review/walkthrough.ts"
import { withPointVerdicts } from "../said.ts"
import { findingAnswers } from "../small-findings.ts"
import { checkedPointWords, type ProofByChecks } from "../step-proof.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { readOutline } from "../task-flow.ts"
import type { StepRecords } from "./records.ts"
import type { DonePoint, PageState, ProofRow } from "./render.ts"
import { sentence } from "./state-plan.ts"

const IMAGE = /\.(png|jpe?g|webp|gif)$/i

type VerificationRun = BuildLog["verification"][number]

export async function collectFindings(
  ctx: Ctx,
  task: Task,
  last: VerificationRun | undefined,
): Promise<PageState["findings"]> {
  const findings: PageState["findings"] = []
  const seen = new Set<string>()
  const kept = await findingAnswers(ctx, task)
  for (const verdict of await withoutExemptNotes(ctx, task, last?.verdicts ?? [])) {
    if (verdict.verdict !== "NOTE" || seen.has(verdict.text)) continue
    seen.add(verdict.text)
    const written = kept(verdict)
    findings.push({
      text: sentence(verdict.text),
      ...(written !== undefined
        ? { answer: { kind: written.stance, at: written.at, note: written.text } }
        : {}),
    })
  }
  return findings
}

export function collectFixNeeds(last: VerificationRun | undefined): PageState["fixNeeds"] {
  if (last === undefined) return undefined
  return last.verdicts
    .filter((v) => v.verdict === "FAIL" || v.verdict === "MISSING")
    .map((v) => ({ kind: v.kind, subject: v.subject, text: sentence(v.text) }))
}

function proofStatus(
  verdict: Verdict | undefined,
  attested: ReadonlyMap<string, Attestation>,
  pointNumber: number,
): ProofRow["status"] {
  if (verdict === undefined) return "checking"
  if (verdict.verdict === "PASS") return "passed"
  if (verdict.verdict === "FAIL") return "failed"
  if (verdict.verdict === "MISSING") return "missing"
  return attested.has(`done:${pointNumber}`) ? "confirmed by you" : "yours to confirm"
}

function proofPicture(
  verdict: Verdict | undefined,
  pictures: ReadonlyMap<string, string>,
): ProofRow["picture"] {
  const cited = verdict?.text.match(/`(evidence\/[^`\s]+)`/)?.[1]
  if (cited === undefined || !IMAGE.test(cited)) return null
  return {
    file: cited,
    caption: pictures.get(cited) ?? sentence(verdict?.text ?? "").replace(/\.$/, ""),
  }
}

/** The points a recorded check proves, where no fresh reviewer was due. */
function checkedRows(
  done: readonly DonePoint[],
  proof: ProofByChecks,
  attested: ReadonlyMap<string, Attestation>,
): ProofRow[] {
  return done.map((point) => {
    const words = checkedPointWords(proof, point.n)
    const theirs = attested.has(`done:${point.n}`) ? "confirmed by you" : "yours to confirm"
    const open = proof.yours.includes(point.n) ? theirs : "checking"
    return {
      n: point.n,
      outcome: point.outcome,
      proof: words ?? "",
      picture: null,
      status: words === null ? open : "passed",
    }
  })
}

export async function collectProofRows(
  ctx: Ctx,
  task: Task,
  {
    done,
    last,
    attestations,
    byChecks,
  }: {
    done: readonly DonePoint[]
    last: VerificationRun | undefined
    attestations: readonly Attestation[]
    byChecks: ProofByChecks | null
  },
): Promise<ProofRow[]> {
  const attested = new Map(attestations.map((a) => [a.item, a]))
  if (byChecks !== null) return checkedRows(done, byChecks, attested)
  if (last === undefined) return []
  const pictures = new Map((last.pictures ?? []).map((p) => [p.file, p.caption]))
  // A points Plan proves a Done means point from its steps: the round's lines carry that result.
  const roundVerdicts = withPointVerdicts(
    await proofOf(ctx, task),
    await verdictsOfRound(ctx, task, last),
  )
  return done.map((point) => {
    const verdict = roundVerdicts.find((v) => v.kind === "done" && v.subject === String(point.n))
    return {
      n: point.n,
      outcome: point.outcome,
      proof: verdict !== undefined ? sentence(verdict.text) : "",
      picture: proofPicture(verdict, pictures),
      status: proofStatus(verdict, attested, point.n),
    }
  })
}

export async function securityChecks(ctx: Ctx, task: Task): Promise<PageState["checks"]> {
  const quality = parseQualityPass(await readQualityLog(ctx, task))
  // After a fix the re-check's result is the one that stands: the first review's counts are of
  // findings that may be fixed by now.
  const securityBlock = quality.get("security")
  const security = securityBlock?.recheckResult ?? securityBlock?.result
  return security !== undefined && security !== null
    ? [{ label: "Security review", result: security }]
    : []
}

/**
 * Verify's review sections follow the change while the person reviews it; once shipped they keep
 * what the person approved. A walkthrough git cannot read now is read at the next refresh.
 */
export async function readScopedWalkthrough(
  ctx: Ctx,
  task: Task,
  reviewing: boolean,
  sources: {
    done: DonePoint[]
    proof: ProofRow[]
    records: StepRecords
    ship: PageState["ship"]
  },
): Promise<Walkthrough | undefined> {
  if (!reviewing || !(await ctx.fs.exists(taskDocPath(task, "verify")))) return undefined
  return await readWalkthrough(ctx, task, { sources })
    .then(async (view) => {
      if (task.type === "chat") return view
      const projection = await workflowChanges(ctx, task)
      return projection.tracked
        ? scopeWalkthrough(view, projection, sliceFilesOf(await readOutline(ctx, task)))
        : view
    })
    .catch(() => undefined)
}
