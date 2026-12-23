// `update --check`: the same release list, channel and licence as an update, and nothing installed.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { compareVersions } from "../update/versions.ts"
import { VERSION } from "../version.ts"
import { resolveUpdateTarget, restingMessage, updateRight } from "./install-update.ts"

/** The newest version this installation could take from its channel. */
export async function checkForUpdate(ctx: Ctx): Promise<
  Result<{
    current: string
    available: string | null
    withheld?: { version: string; until: number }
    message: string
  }>
> {
  const right = await updateRight(ctx)
  const target = await resolveUpdateTarget(ctx, undefined, right)
  if (!target.ok) return target
  const { version, withheld } = target.data
  const newer = compareVersions(version, VERSION) > 0
  return ok({
    current: VERSION,
    available: newer ? version : null,
    ...(withheld === undefined ? {} : { withheld }),
    message: newer
      ? `QualityLayer ${version} is available; this is ${VERSION}. Install it with: qualitylayer update`
      : restingMessage(target.data, right),
  })
}
