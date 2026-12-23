import { checkKeys } from "../../src/core/checks-keys.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"

/** The key a check record of this command carries now; null when it cannot be worked out. */
export const checkKey = async (
  ctx: Ctx,
  task: Task,
  command: string,
  bunVersion?: string,
  unavailable?: (reason: string) => void,
): Promise<string | null> =>
  (await checkKeys(ctx, task, command, { bunVersion, unavailable }))?.key ?? null
