// Text a check printed, made safe to show and store: no ANSI, bidi or control characters, no secrets.

const SECRET_PATTERNS: readonly RegExp[] = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bglpat-[\w.-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

/** Values whose name or place says what they are; what stands before one stays, so the line still reads. */
const NAMED_SECRETS: readonly RegExp[] = [
  /(:\/\/[^\s/:@]{0,200}:)[^\s/@]{1,500}(?=@)/g,
  /(\b[\w-]{0,60}(?:secret|token|password|passwd|api[_-]?key)=)(?![={])(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;&]+)/gi,
  /(\b[A-Z0-9_]{1,60}_KEY=)(?!=)(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;&]+)/g,
  /("[\w-]{0,60}(?:secret|token|password|passwd|api[_-]?key)" ?: ?)"[^"\n]+"/gi,
  /(\b[A-Z0-9_]{0,60}(?:SECRET|TOKEN|PASSWORD|PASSWD|_KEY)["']?: ?)(?:"[^"\n]+"|'[^'\n]+'|\S{8,}$)/gm,
]

/** C0 controls but tab, newline and carriage return, then DEL and the bidi marks and overrides. */
const DISALLOWED_CODES: readonly (readonly [first: number, last: number])[] = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x7f],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
]

function isDisallowedControlOrBidi(code: number): boolean {
  const isPrintableAscii = code >= 0x20 && code <= 0x7e
  if (isPrintableAscii) return false
  return DISALLOWED_CODES.some(([first, last]) => code >= first && code <= last)
}

/** Advances past a CSI escape sequence (`ESC [ ...`) returning the final index, or -1 if incomplete. */
function skipCsiSequence(raw: string, start: number): number {
  let j = start + 2
  while (j < raw.length && raw.charCodeAt(j) >= 0x30 && raw.charCodeAt(j) <= 0x3f) j++
  while (j < raw.length && raw.charCodeAt(j) >= 0x20 && raw.charCodeAt(j) <= 0x2f) j++
  return j < raw.length && raw.charCodeAt(j) >= 0x40 && raw.charCodeAt(j) <= 0x7e ? j : -1
}

/** Advances past an OSC escape sequence (`ESC ] ... BEL|ST`) returning the final index, or -1. */
function skipOscSequence(raw: string, start: number): number {
  for (let j = start + 2; j < raw.length; j++) {
    const c = raw.charCodeAt(j)
    if (c === 0x07) return j
    if (c === 0x1b && j + 1 < raw.length && raw.charCodeAt(j + 1) === 0x5c) return j + 1
  }
  return -1
}

/** The last index of the CSI or OSC sequence starting at the ESC at `at`, or -1. */
function escapeSequenceEnd(raw: string, at: number): number {
  const next = raw.charCodeAt(at + 1)
  if (next === 0x5b) return skipCsiSequence(raw, at)
  return next === 0x5d ? skipOscSequence(raw, at) : -1
}

function stripAnsiAndControlChars(raw: string): string {
  let out = ""
  let i = 0
  while (i < raw.length) {
    const code = raw.charCodeAt(i)
    const end = code === 0x1b && i + 1 < raw.length ? escapeSequenceEnd(raw, i) : -1
    if (end !== -1) {
      i = end + 1
      continue
    }
    if (!isDisallowedControlOrBidi(code)) out += raw[i]
    i++
  }
  return out
}

/** Strips ANSI escapes, bidi overrides, control characters, and redacts secret tokens. */
export function sanitizeDiagnosticText(raw: string, maxLength = 2000): string {
  let clean = stripAnsiAndControlChars(raw)
  for (const pattern of SECRET_PATTERNS) {
    clean = clean.replace(pattern, "[REDACTED]")
  }
  for (const pattern of NAMED_SECRETS) clean = clean.replace(pattern, "$1[REDACTED]")
  return clean.trim().slice(0, maxLength)
}
