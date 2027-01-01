// One read through the person's own `gh`, as the JSON it printed.

import type { Ctx } from "../ctx.ts"
import { signedOutWords } from "./integrations/tickets.ts"
import { run } from "./ship/pull-request-run.ts"

/** Throws with what to do in words; `what` names what was to be read, for those words. */
export async function ghJson(
  ctx: Ctx,
  root: string,
  args: readonly string[],
  what: string,
): Promise<unknown> {
  const done = await run(ctx, root, ["gh", ...args])
  if (!done)
    throw Error("gh is not installed. Install it (https://cli.github.com), then gh auth login.")
  if (done.code !== 0) {
    const said = done.stderr.trim().split("\n")[0]?.slice(0, 300) ?? ""
    throw Error(signedOutWords("gh", said, what) ?? `gh could not read the ${what}: ${said}`)
  }
  return JSON.parse(done.stdout)
}
