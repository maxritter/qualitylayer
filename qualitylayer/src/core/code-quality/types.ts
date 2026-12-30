export type QualityMode = "structure" | "duplication" | "metrics" | "lint"

export type QualityInput = {
  binary: string
  root: string
  files: readonly string[]
  mode: QualityMode
  timeoutMs?: number
  env?: Record<string, string>
}

export type QualityLocation = {
  path: string
  line: number
  endLine: number
  startColumn?: number
  endColumn?: number
  columnKind?: string
}

export type QualityFinding = QualityLocation & {
  id: string
  rule: string
  message: string
  actual?: number
  threshold?: number
  related?: QualityLocation[]
}

export type QualityRunOptions = {
  cwd: string
  timeoutMs: number
  maxStdoutBytes: number
  maxStderrBytes: number
  env?: Record<string, string>
}

export type QualityRunOutput = {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut?: boolean
  unavailable?: boolean
  outputExceeded?: boolean
  error?: string
  version?: string
}

export type QualityRunner = (
  argv: readonly string[],
  options: QualityRunOptions,
) => Promise<QualityRunOutput>

type QualityEvidence = {
  findings: QualityFinding[]
  elapsedMs: number
  exitCode?: number | null
  version?: string
  stderr?: string
}

export type QualityResult = QualityEvidence &
  (
    | { status: "complete"; metrics?: string }
    | { status: "unavailable" | "failed" | "timed_out"; reason: string }
  )
