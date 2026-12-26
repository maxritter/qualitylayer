import { isUnderTempDir } from "../core/platform.ts"
import type { Ctx } from "../ctx.ts"

export const TUNING = { streamOnlyNoTimeout: false, dropOnMemoryPressure: false }

export function tuningFor(ctx: Pick<Ctx, "env" | "home">): typeof TUNING {
  const tuning = { ...TUNING }
  const asked = ctx.env.get("QUALITYLAYER_TUNING")
  if (asked === undefined || !isUnderTempDir(ctx.home)) return tuning
  for (const item of asked.split(",")) {
    const [name, value] = item.split("=")
    if (name !== undefined && name in tuning && (value === "0" || value === "1"))
      tuning[name as keyof typeof TUNING] = value === "1"
  }
  return tuning
}
