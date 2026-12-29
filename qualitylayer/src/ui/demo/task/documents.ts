// The names of the demo task's files. Each area writes its own: `plan.ts`, `implement.ts`, `verify.ts`.

import { NAMES, type Step } from "../../../core/docs/names.ts"

/** The file of each step: `01-plan.md`, `02-implement.md`, `03-verify.md`. */
export const TASK_FILES: Readonly<Record<Step, string>> = NAMES
