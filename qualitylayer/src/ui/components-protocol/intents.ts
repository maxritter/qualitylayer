// Allowlist validator and sanitizer for ql:component-v1 intents.
// No bridge message can approve a gate, write files, or read outside checkout bounds.

import type { ComponentIntent, ComponentIntentName } from "../../factory-contracts.ts"

const ANCHOR_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/
const BIDI_CONTROL_RE = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/
/** `C:` as well as `https:`. */
const DRIVE_OR_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/
const ITEM_ID_MAX = 128
const FEEDBACK_TEXT_MAX = 2000
const FILE_PATH_MAX = 512
const LINE_MAX = 1_000_000

function isAsciiControl(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return code < 0x20 || code === 0x7f
}

/** Strip ASCII control chars (except \n/\t) and Unicode bidi overrides from user-facing strings. */
function stripUnsafeControls(text: string): string {
  return [...text]
    .filter((ch) => ch === "\n" || ch === "\t" || !(isAsciiControl(ch) || BIDI_CONTROL_RE.test(ch)))
    .join("")
}

function isSafePathSegment(segment: string): boolean {
  if (segment === "" || segment === "." || segment === "..") return false
  return !segment.includes("\\") && ![...segment].some(isAsciiControl)
}

/** Validate a checkout-relative repository path (no absolute paths, drive letters, UNC, `..`, or URI schemes). */
export function isSafeCheckoutRelativePath(raw: unknown): raw is string {
  if (typeof raw !== "string") return false
  const trimmed = raw.trim()
  if (trimmed.length > FILE_PATH_MAX) return false
  if (trimmed.startsWith("~") || DRIVE_OR_SCHEME_RE.test(trimmed)) return false
  return trimmed.split("/").every(isSafePathSegment)
}

function itemIdOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const itemId = stripUnsafeControls(raw).trim()
  return itemId === "" || itemId.length > ITEM_ID_MAX ? null : itemId
}

function isLineNumber(line: unknown): line is number {
  return typeof line === "number" && Number.isInteger(line) && line >= 1 && line <= LINE_MAX
}

function openFileIntent({ path, line }: Record<string, unknown>): ComponentIntent | null {
  if (!isSafeCheckoutRelativePath(path)) return null
  if (line === undefined) return { intent: "open-file", path: path.trim() }
  return isLineNumber(line) ? { intent: "open-file", path: path.trim(), line } : null
}

function openAnchorIntent(raw: Record<string, unknown>): ComponentIntent | null {
  if (typeof raw.anchor !== "string") return null
  const anchor = raw.anchor.replace(/^#/, "").trim()
  return ANCHOR_RE.test(anchor) ? { intent: "open-anchor", anchor } : null
}

function selectItemIntent(raw: Record<string, unknown>): ComponentIntent | null {
  const itemId = itemIdOf(raw.itemId)
  return itemId === null ? null : { intent: "select-item", itemId }
}

function feedbackNoteIntent(raw: Record<string, unknown>): ComponentIntent | null {
  if (typeof raw.text !== "string") return null
  const text = stripUnsafeControls(raw.text).trim().slice(0, FEEDBACK_TEXT_MAX)
  if (text === "") return null
  if (raw.itemId === undefined) return { intent: "stage-feedback-note", text }
  const itemId = itemIdOf(raw.itemId)
  return itemId === null ? null : { intent: "stage-feedback-note", text, itemId }
}

const INTENT_VALIDATORS: Readonly<
  Record<ComponentIntentName, (raw: Record<string, unknown>) => ComponentIntent | null>
> = {
  "open-file": openFileIntent,
  "open-anchor": openAnchorIntent,
  "select-item": selectItemIntent,
  "stage-feedback-note": feedbackNoteIntent,
}

function isIntentName(name: unknown): name is ComponentIntentName {
  return typeof name === "string" && Object.hasOwn(INTENT_VALIDATORS, name)
}

/**
 * Validate and normalize an incoming intent payload against the manifest's declared `allowedIntents`.
 * Returns `null` when the intent is forbidden, undeclared, or malformed.
 */
export function validateComponentIntent(
  raw: Record<string, unknown>,
  allowedIntents: readonly ComponentIntentName[],
): ComponentIntent | null {
  const name = raw.intent
  if (!isIntentName(name) || !allowedIntents.includes(name)) return null
  return INTENT_VALIDATORS[name](raw)
}
