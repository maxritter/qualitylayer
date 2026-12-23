import { approvedDigest } from "../../src/core/stop/approved-digest.ts"
import { stopsOfRun } from "../../src/core/stop/stops.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/server/api-types.ts"
import {
  incompleteProof,
  type PageReport,
  pageProblems,
  type Recorder,
  readPage,
} from "./page-evidence.ts"
import {
  changeTarget,
  checkEdge,
  checkReturn,
  type FixtureApi,
  type ReturnTrip,
  sendComments,
} from "./page-feedback.ts"

type Owned = { owned: Task; task: TaskDetail }

/** Take the evidence before the decision. A later round overwrites the same artifact. */
export class PageJourney {
  readonly pages: PageReport[] = []
  trip: ReturnTrip | null = null
  constructor(
    private recorder: Recorder,
    private api: FixtureApi,
    private read: (id: string) => Promise<Owned>,
    private sendBack?: string,
  ) {}

  async before(
    id: string,
    expected?: ResolvedFactoryRun,
  ): Promise<{ changes?: boolean; pageDigest?: string }> {
    const { owned, task } = await this.read(id)
    const run = task.factoryRun
    const attempt = run?.attempts.find((a) => a.attemptId === run.executingAttemptId)
    if (
      !run ||
      !attempt ||
      (expected &&
        (expected.runId !== run.runId || expected.executingAttemptId !== attempt.attemptId))
    )
      throw new Error("Missing or stale factory attempt")
    const stop = stopsOfRun(run).find((s) => s.id === attempt.stageId)
    const view = task.stops?.[attempt.stageId]
    if (!stop || !view || view.stop !== stop.id || view.state !== "open" || !stop.gate)
      throw new Error(`TaskDetail has no open stop for ${attempt.stageId}`)
    const { report, spot } = await readPage(
      this.recorder,
      owned,
      id,
      view,
      stop,
      {
        ...attempt,
        returnStartedAt:
          this.trip && this.trip.stop === stop.id
            ? checkEdge(run, this.trip).next.startedAt
            : undefined,
      },
      this.pages.length + 1,
    )
    this.pages.push(report)
    const version = report.digest ? { pageDigest: report.digest } : {}
    const final = run.pinnedSpec.blueprint.stages[stop.id]?.gates[stop.gate]?.final
    if (!final || !this.sendBack) return version
    if (this.trip) {
      this.trip.returned = checkReturn(run, this.trip, report.digest)
      const gaps = incompleteProof(report)
      if (gaps.length) throw new Error(`Fixture withheld final approval: ${gaps.join(", ")}`)
      return version
    }
    if (!spot || !report.file || !report.digest || report.fallback !== false)
      throw new Error("Cannot comment on a missing or unrendered page")
    const expectedStage = changeTarget(run, stop.id, stop.gate)
    const comments = await sendComments(
      this.api,
      id,
      task.comments,
      report.file,
      spot,
      this.sendBack,
      stop.surface === "stage" ? stop.id : undefined,
    )
    this.trip = {
      attempt: attempt.attemptId,
      stop: stop.id,
      expectedStage,
      digest: report.digest,
      ...comments,
    }
    return { ...version, changes: true }
  }

  async after(id: string, decision: "approved" | "sent back") {
    const page = this.pages.at(-1)
    const { owned, task } = await this.read(id)
    const run = task.factoryRun
    const stop = run && stopsOfRun(run).find((s) => s.id === page?.stop)
    if (!page || !stop || !run) throw new Error("No matching page decision")
    page.decision = decision
    if (decision === "approved") {
      page.approvalDigest = await approvedDigest(this.recorder.ctx, owned, stop)
      const attempt = run.attempts.find((a) => a.attemptId === page.attemptId)
      if (
        !attempt?.gates.some(
          (g) => g.gateId === stop.gate && g.state === "approved" && g.decidedBy === "app",
        )
      )
        page.problems.push("Factory did not record the App approval for this attempt")
    }
    if (decision === "sent back" && this.trip) {
      const trip = this.trip
      checkEdge(run, trip)
      for (const comment of [trip.pageComment, trip.codeComment]) {
        const saved = task.comments.find((c) => c.id === comment.id)
        if (saved?.delivered || saved?.resolved !== undefined) Object.assign(comment, saved)
        else page.problems.push(`No delivery receipt for ${comment.doc}`)
      }
    }
  }

  problems(run: ResolvedFactoryRun | null) {
    const failures = this.pages.flatMap(pageProblems)
    if (this.sendBack && !this.trip?.returned) failures.push("Send-back round trip incomplete")
    if (!run || !this.pages.length) failures.push("No factory stop evidence")
    if (run)
      for (const attempt of run.attempts) {
        for (const gate of attempt.gates) {
          if (gate.kind === "publish" || !["approved", "changes-requested"].includes(gate.state))
            continue
          if (
            !this.pages.some(
              (p) =>
                p.attemptId === attempt.attemptId &&
                p.decision === (gate.state === "approved" ? "approved" : "sent back"),
            )
          )
            failures.push(`Missing evidence for ${attempt.attemptId}`)
        }
      }
    return failures
  }
}
