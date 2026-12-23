// `qualitylayer component grants | revoke <ref>`: what the person allowed here, and taking it back.
// Allowing stays the person's in the App.

import { readCheckoutGrants, revokeGrant } from "../../core/factory-runtime/component-consent.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type { ComponentGrant, ComponentScope } from "../../factory-contracts.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { strictArgs } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

export const GRANTS_USAGE = "qualitylayer component grants [--json]"
export const REVOKE_USAGE =
  "qualitylayer component revoke <ref> [--json]   (takes its permission back; only the person allows it again, in the App)"

export async function handleGrants(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, GRANTS_USAGE, { max: 0 })
  if (!parsed.ok) return parsed
  const here = await repoAt(ctx)
  if (!here.ok) return here
  const data = await readCheckoutGrants(ctx, here.data)
  return {
    ok: true,
    data,
    terminalText:
      data.grants.length === 0
        ? "Nothing is allowed in this checkout. The person allows a component in the App."
        : data.grants
            .map(
              (g) =>
                `${g.id}  ${g.kind}  ${g.capabilities?.join(", ") || "run"}  allowed ${new Date(g.grantedAt).toISOString()}`,
            )
            .join("\n"),
  }
}

export async function handleRevoke(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, REVOKE_USAGE, {})
  if (!parsed.ok) return parsed
  const [ref] = parsed.data.words
  if (!ref) return bad(`usage: ${REVOKE_USAGE}`)
  const here = await repoAt(ctx)
  if (!here.ok) return here
  const held = await readCheckoutGrants(ctx, here.data)
  const revoked = held.grants.filter((grant) => grant.id === ref || grant.id === `local/${ref}`)
  if (revoked.length === 0)
    return bad(`${ref} has no permission here. \`qualitylayer component grants\` lists them.`)
  return takeBack(ctx, here.data, revoked, held.epoch)
}

async function takeBack(
  ctx: Ctx,
  scope: ComponentScope,
  revoked: readonly ComponentGrant[],
  since: number,
): Promise<Result<unknown>> {
  let epoch = since
  for (const { kind, id, digest } of revoked) {
    const done = await revokeGrant(ctx, scope, { kind, id, digest, expectedEpoch: epoch })
    if (!done.ok) return bad(`${done.message} Run the command again.`)
    epoch = done.data.epoch
  }
  return {
    ok: true,
    data: { revoked, epoch },
    terminalText: `${revoked[0]?.id} may no longer run here. Only the person allows it again, in the App.`,
  }
}
