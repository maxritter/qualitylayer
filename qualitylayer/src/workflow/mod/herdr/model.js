// Pure helpers of the QualityLayer panel: no Herdr or GPUI imports, so they test in Bun.

export const TABS = ["workflows", "artifacts"];

/** Picks the starting tab from init props or live mod props; the older task/board names open Workflows. */
export function initialTab(initProps, liveProps) {
  const candidate = initProps?.tab ?? liveProps?.tab;
  return candidate === "artifacts" ? "artifacts" : "workflows";
}

/**
 * The folder the panel follows: the focused terminal's, else the last one it followed. With the panel
 * itself (or any mod pane) in focus there is no terminal, so the last folder stays.
 */
export function followedFolder(focused, last) {
  const terminal = typeof focused?.terminal === "string" && focused.terminal !== "";
  return terminal && typeof focused.cwd === "string" && focused.cwd !== "" ? focused.cwd : (last ?? null);
}

/** A question answer in the App's batch shape: a choice's index, own words, or Tell me more. */
export function answerBody(question, move) {
  const base = {
    id: question.id,
    ...(question.batch ? { batch: question.batch } : {}),
    ...(question.revision ? { revision: question.revision } : {}),
  };
  if (move.kind === "choice") return { ...base, choice: move.index };
  if (move.kind === "text") return { ...base, text: move.text };
  return { ...base, more: { request: move.text || "Tell me more about the choices." } };
}

/** Every open question of the batch with its recommendation, as the App's Use all recommended. */
export function takeAllBodies(question) {
  return question.takeAll.map(m => ({
    id: m.id,
    ...(question.batch ? { batch: question.batch } : {}),
    ...(m.revision ? { revision: m.revision } : {}),
    choice: m.choice,
  }));
}

/** The App's gate decision: approve (the Plan or the change), or Give feedback with the words. */
export function gateBody(gateId, decision, remark) {
  return {
    decision,
    ...(gateId ? { gateId } : {}),
    ...(remark ? { remark } : {}),
  };
}

/** "4 min", "26 h", "3 d": a time already gone, rounded down. Accepts ms or ISO timestamps. */
export function elapsed(since, now) {
  const ms = typeof since === "number" ? since : typeof since === "string" && since !== "" ? Date.parse(since) : Number.NaN;
  if (!Number.isFinite(ms)) return "";
  const minutes = Math.max(1, Math.floor((now - ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

/** The main button of a Plan approval: build in the agent's waiting session, Send changes, or approve. */
export function planPrimary(buildHere, hasFeedback) {
  if (hasFeedback) return { label: "Send changes", move: "changes" };
  if (buildHere) return { label: buildHere.label, move: "build-here" };
  return { label: "Approve Plan", move: "approve" };
}

export {
  artifactBrowserRoot,
  artifactKey,
  artifactOpenArgs,
  artifactRoute,
  codeWords,
  openWords,
  projectFirst,
  projectLabel,
  railLabels,
  shownStage,
  splitArtifacts,
  stepStatus,
  taskSlug,
  workflowsBadge,
} from "./model-views.js";
