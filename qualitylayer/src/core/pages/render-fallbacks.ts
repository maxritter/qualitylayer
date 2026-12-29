// Marker fallback formatters (`fallbackOf`) for QualityLayer-managed document sections.

import { parseArtifactReference } from "../artifact/reference.ts"
import type { Marker } from "../docs/markers.ts"
import { type Answered, markdownTable, type PageState, when } from "./render-types.ts"

const ANSWER_WORDS: Record<string, string> = {
  agree: "agreed",
  change: "change asked",
  accept: "accepted",
  confirm: "confirmed",
  fix: "fix asked",
  record: "recorded",
  fine: "fine",
  kept: "kept",
  taken: "taken",
}

const answerWords = (answer: Answered) => ANSWER_WORDS[answer.kind] ?? answer.kind

function doneMeansText(state: PageState): string {
  if (state.done.length === 0) return "Not written yet."
  const points = state.done.map(
    (p) => `${p.n}. **${p.outcome}.**${p.how !== "" ? ` ${p.how}` : ""}`,
  )
  const answer = state.doneAnswer
  if (answer === undefined) return points.join("\n")
  const label = answer.kind === "agree" ? "looks right" : answerWords(answer)
  return `${points.join("\n")}\n\n**Your answer:** ${label} · ${when(answer.at)}`
}

function decidedText(state: PageState): string {
  if (state.decided.length === 0) return "No questions so far."
  return markdownTable(
    ["#", "Question", "Your answer"],
    state.decided.map((d) => [String(d.n), d.what, d.answer]),
  )
}

/** The address of a file of the task folder in the document `doc` of that folder, as any reader follows it. */
const linkFrom = (doc: string, file: string): string =>
  "../".repeat(doc.split("/").length - 1) + file

function artifactText(name: string, state: PageState, doc: string): string {
  const artifact = state.artifacts[name]
  if (artifact === undefined || artifact === null) {
    return parseArtifactReference(name)?.scope === "project"
      ? `**Project artifact: ${name}.** Unavailable in this view. Open it in the owning project.`
      : `**Artifact: ${name}.** Not drawn yet.`
  }
  const purpose = artifact.purpose !== "" ? ` ${artifact.purpose.replace(/\.?$/, ".")}` : ""
  const title = artifact.title.replace(/\.$/, "")
  // A two-file Plan links its picture of this exact source revision, so the file reads on its own.
  if (artifact.picture !== undefined) {
    const alt = `${title.replace(/[[\]]/g, "")} · ${artifact.picture.state}`
    return `![${alt}](${linkFrom(doc, artifact.picture.file)})\n\n**Artifact: ${title}.**${purpose} The picture shows its ${artifact.picture.state}; what it does is described in this Plan.`
  }
  return `**Artifact: ${title}.**${purpose} Shown in QualityLayer, on the author's Mac only.`
}

/** Under a decision: the person's answer, or that it waits for them, which only a Your call does. */
function decideText(answer: Answered | undefined, asked: boolean): string {
  if (answer === undefined) return asked ? "**Your call:** waits for your review." : ""
  const trimmed = answer.note?.trim() ?? ""
  const note = trimmed !== "" ? `: ${trimmed}` : ""
  return `**Your call:** ${answerWords(answer)} · ${when(answer.at)}${note}`
}

function slicesText(state: PageState, live: boolean): string {
  if (state.slices.length === 0) return "No slices yet."
  if (live) {
    return markdownTable(
      ["#", "Slice", "In plain words", "Now"],
      state.slices.map((s) => [String(s.n), s.title, s.plain, s.now]),
    )
  }
  return markdownTable(
    ["#", "Slice", "Tasks"],
    state.slices.map((s) => [String(s.n), s.title, String(s.tasks)]),
  )
}

function approvalText(approval: PageState["approval"]): string {
  const at = approval.at !== undefined ? ` · ${when(approval.at)}` : ""
  if (approval.state === "approved") return `Approved${at}.`
  if (approval.state === "changes") return `Changes asked${at}.`
  return "Waits for your approval."
}

function decisionsText(state: PageState): string {
  if (state.decisions.length === 0) return "None so far: the build follows the Plan as approved."
  return state.decisions
    .flatMap((d) => [
      `- ${d.slice === null ? "The Plan" : `Slice ${d.slice}`} · ${d.text}`,
      ...(d.replaced ?? []).map((earlier) => `  - Replaced · ${earlier}`),
    ])
    .join("\n")
}

function proofText(state: PageState, doc: string): string {
  if (state.proof.length === 0) return "Not checked yet."
  return markdownTable(
    ["Done means", "Proof", ""],
    state.proof.map((p) => [
      `${p.n}. ${p.outcome}`,
      p.picture !== null ? `![${p.picture.caption}](${linkFrom(doc, p.picture.file)})` : p.proof,
      p.status,
    ]),
  )
}

function shipText(state: PageState): string {
  const base = state.walkthrough?.ship.base
  const branch =
    state.ship.branch !== null
      ? ` Branch \`${state.ship.branch}\`${base ? `, to \`${base}\`` : ""}.`
      : ""
  if (state.ship.pr !== null)
    return `${state.ship.shipped ? "Shipped" : "Opened"} as pull request #${state.ship.pr}.${branch}`
  if (state.ship.shipped) return `Shipped.${branch}`
  if (state.ship.approvedAt !== undefined)
    return `Approved · ${when(state.ship.approvedAt)}.${branch}`
  return `Not shipped yet.${branch}`
}

type FallbackFormatter = (state: PageState, arg: string | undefined, doc: string) => string

const FALLBACKS: Record<string, FallbackFormatter> = {
  "done-means": (state) => doneMeansText(state),
  decided: (state) => decidedText(state),
  artifact: (state, arg, doc) => artifactText(arg ?? "", state, doc),
  decide: (state, arg) =>
    decideText(
      state.decides[arg ?? ""],
      state.yourCalls === undefined || state.yourCalls.includes(arg ?? ""),
    ),
  slices: (state, arg) => slicesText(state, arg === "live"),
  approve: (state) => approvalText(state.approval),
  decisions: (state) => decisionsText(state),
  proof: (state, _, doc) => proofText(state, doc),
  ship: (state) => shipText(state),
}

/**
 * The text QualityLayer writes between a marker's lines; null for a marker it does not fill. `doc` is the
 * file the marker stands in, from the task folder.
 */
export function fallbackOf(
  marker: Pick<Marker, "name" | "args">,
  state: PageState,
  doc: string,
): string | null {
  const writer = FALLBACKS[marker.name]
  return writer === undefined ? null : writer(state, marker.args[0], doc)
}
