import {
  type Direction,
  FRAME_SCHEMA,
  type Frame,
  LIMITS,
  VIEWER_STATE_BYTES,
  type ViewerState,
  validSize,
} from "./protocol.ts"

const encoder = new TextEncoder()

const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max
const text = (v: unknown, max = 4096): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max
const binary = (v: unknown, limit: number) => v instanceof Uint8Array && v.length <= limit
const onlyKeys = (obj: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(obj).every((key) => allowed.includes(key))
const optBool = (v: unknown) => v === undefined || typeof v === "boolean"

function validInputBoundary(v: unknown): boolean {
  if (v === undefined) return true
  if (typeof v !== "object" || v === null) return false
  const b = v as Record<string, unknown>
  const validIds = integer(b.generation, 1) && integer(b.sequence, 1)
  const validText = text(b.nativeSession, 128) && text(b.task, 512)
  return validIds && validText && onlyKeys(b, ["generation", "nativeSession", "sequence", "task"])
}

function validRestartPermission(v: unknown): boolean {
  if (v === undefined) return true
  if (typeof v !== "object" || v === null) return false
  const p = v as Record<string, unknown>
  return (
    text(p.nativeSession, 128) && integer(p.inputAt) && onlyKeys(p, ["nativeSession", "inputAt"])
  )
}

function validFreshResult(f: Record<string, unknown>): boolean {
  const validHead =
    integer(f.generation, 1) && typeof f.request === "string" && /^[a-f0-9]{32}$/.test(f.request)
  if (!validHead) return false
  if (f.status === "started") {
    const allowed = ["type", "generation", "request", "status", "run", "nextGeneration"]
    return text(f.run, 128) && integer(f.nextGeneration, 1) && onlyKeys(f, allowed)
  }
  const allowed = ["type", "generation", "request", "status", "message"]
  return f.status === "failed" && text(f.message, 2048) && onlyKeys(f, allowed)
}

function validReadyFrame(f: Record<string, unknown>): boolean {
  const validIds = integer(f.protocol, 1) && text(f.run, 128) && integer(f.generation, 1)
  const validProc = integer(f.pid, 1) && text(f.processStart)
  const validFlags =
    optBool(f.guardedRestart) &&
    optBool(f.permissionRestart) &&
    optBool(f.acknowledges) &&
    optBool(f.guardedInput)
  return validIds && validProc && validFlags
}

function validReplayBegin(f: Record<string, unknown>): boolean {
  const validKind = f.kind === "replay" || f.kind === "rebuild"
  const validMeta = integer(f.epoch, 1) && validSize(f.cols, f.rows)
  return validMeta && validKind && typeof f.truncated === "boolean" && integer(f.upTo)
}

const CONTROL_ACTIONS = new Set(["interrupt", "stop", "move", "take-control"])
const RUN_STATUSES = new Set(["validated", "starting", "running", "stopping", "stopped", "failed"])
const ATTENTION_KINDS = new Set(["attention", "waiting", "clear"])

const FRAME_VALIDATORS: Record<keyof typeof FRAME_SCHEMA, (f: Record<string, unknown>) => boolean> =
  {
    hello: (f) => integer(f.protocol, 1) && text(f.token, 256),
    input: (f) => binary(f.data, LIMITS.inputBytes) && validInputBoundary(f.boundary),
    "input-result": (f) =>
      integer(f.generation, 1) && integer(f.sequence, 1) && typeof f.accepted === "boolean",
    resize: (f) => validSize(f.cols, f.rows),
    control: (f) =>
      typeof f.action === "string" && CONTROL_ACTIONS.has(f.action) && integer(f.generation, 1),
    attach: (f) => integer(f.generation, 1),
    ack: (f) => integer(f.bytes) && onlyKeys(f, ["type", "bytes"]),
    restart: (f) =>
      integer(f.generation, 1) &&
      integer(f.sequence, 1) &&
      validRestartPermission(f.permission) &&
      onlyKeys(f, ["type", "generation", "sequence", "permission"]),
    "guarded-stop": (f) =>
      integer(f.generation, 1) &&
      integer(f.sequence, 0) &&
      onlyKeys(f, ["type", "generation", "sequence"]),
    fresh: (f) => {
      const validIds = integer(f.generation, 1) && integer(f.sequence, 1)
      const validReq = typeof f.request === "string" && /^[a-f0-9]{32}$/.test(f.request)
      return validIds && validReq && onlyKeys(f, ["type", "generation", "sequence", "request"])
    },
    "fresh-result": validFreshResult,
    ready: validReadyFrame,
    output: (f) => integer(f.seq, 1) && binary(f.data, 32 * 1024),
    "replay-begin": validReplayBegin,
    "replay-chunk": (f) => integer(f.epoch, 1) && binary(f.data, 32 * 1024),
    "replay-end": (f) => integer(f.epoch, 1),
    status: (f) =>
      typeof f.status === "string" && RUN_STATUSES.has(f.status) && validSize(f.cols, f.rows),
    attention: (f) => typeof f.kind === "string" && ATTENTION_KINDS.has(f.kind),
    resync: (f) => text(f.reason),
    error: (f) => text(f.code, 128) && text(f.message),
    exit: (f) => integer(f.code, -2147483648, 2147483647) && typeof f.cleanupComplete === "boolean",
  }

/** By name in a map: what a message calls itself can reach nothing but these. */
const VALIDATORS = new Map(Object.entries(FRAME_VALIDATORS))

export function validateFrame(value: unknown, direction?: Direction): Frame {
  if (!value || typeof value !== "object") throw new Error("invalid frame")
  const f = value as Record<string, unknown>
  const type = f.type as keyof typeof FRAME_SCHEMA
  const schema = Object.hasOwn(FRAME_SCHEMA, type) ? FRAME_SCHEMA[type] : undefined
  if (!schema || (direction && schema.direction !== direction))
    throw new Error("unknown or wrong-direction frame")
  const valid = VALIDATORS.get(type)
  if (typeof valid !== "function" || !valid(f)) throw new Error(`invalid ${type} frame`)
  return value as Frame
}

const VIEWER_KEYS = [
  "type",
  "generation",
  "controller",
  "canType",
  "canStop",
  "canResize",
  "canTakeControl",
] as const

function hasValidViewerShape(
  state: Record<string, unknown>,
  value: unknown,
  proof: boolean,
): boolean {
  const exactKeys =
    Object.keys(state).length === VIEWER_KEYS.length + Number(proof) &&
    VIEWER_KEYS.every((key) => Object.hasOwn(state, key))
  const validTypes =
    state.type === "viewer-state" &&
    integer(state.generation, 1) &&
    VIEWER_KEYS.slice(2).every((key) => typeof state[key] === "boolean")
  return (
    exactKeys && validTypes && encoder.encode(JSON.stringify(value)).length <= VIEWER_STATE_BYTES
  )
}

export function validateViewerState(value: unknown): ViewerState {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid viewer state")
  const state = value as Record<string, unknown>
  const proof = Object.hasOwn(state, "pickerProof")
  if (!hasValidViewerShape(state, value, proof)) throw new Error("invalid viewer state")
  const badTyping = Boolean(state.canType) && (!state.controller || !state.canTakeControl)
  if (badTyping || (Boolean(state.canResize) && !state.canType))
    throw new Error("inconsistent viewer state")
  const validProof =
    !proof ||
    (Boolean(state.canType) &&
      typeof state.pickerProof === "string" &&
      /^[a-f0-9]{64}$/.test(state.pickerProof))
  if (!validProof) throw new Error("invalid picker proof")
  return value as ViewerState
}
