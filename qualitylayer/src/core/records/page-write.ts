// A page of a project that is written or renamed, with the records that are kept under its name.

import type { Ctx } from "../../ctx.ts"
import { artifactAddress, ownerRootMoves, readAliases } from "./artifact-alias-store.ts"
import type { RecordOwner } from "./contract.ts"
import { artifactAliasWrite, moveArtifactWithRecords } from "./record-aliases.ts"

/** A page that took the name of a renamed one: the records under that name are not its own. */
async function hasRetiredName(ctx: Ctx, owner: RecordOwner) {
  const { file } = artifactAddress(owner)
  const moves = await ownerRootMoves(ctx, owner, await readAliases(ctx, owner))
  const latest = moves.findLast((move) => move.to === file || move.from === file)
  return latest?.complete === true && latest.to !== file && !latest.adoption
}

type Change = { content: string; expected: string; write: () => Promise<void> }

/** False where no record is its own, so nothing was written yet. `to` renames it. */
export async function writeWithRecords(
  ctx: Ctx,
  owner: RecordOwner,
  to: string | null,
  change: Change,
): Promise<boolean> {
  if (await hasRetiredName(ctx, owner)) return false
  if (to === null) await artifactAliasWrite(ctx, owner, change)
  else await moveArtifactWithRecords(ctx, owner, to, change.expected)
  return true
}
