// One read through the person's own `gh`, as the JSON it printed.

import type { Ctx } from "../ctx.ts"
import { signedOutWords } from "./integrations/tickets.ts"
import { run } from "./ship/pull-request-run.ts"

async function printed(
  ctx: Ctx,
  root: string,
  args: readonly string[],
  what: string,
): Promise<string> {
  const done = await run(ctx, root, ["gh", ...args])
  if (!done)
    throw Error("gh is not installed. Install it (https://cli.github.com), then gh auth login.")
  if (done.code !== 0) {
    const said = done.stderr.trim().split("\n")[0]?.slice(0, 300) ?? ""
    throw Error(signedOutWords("gh", said, what) ?? `gh could not read the ${what}: ${said}`)
  }
  return done.stdout
}

/** Throws with what to do in words; `what` names what was to be read, for those words. */
export const ghJson = async (
  ctx: Ctx,
  root: string,
  args: readonly string[],
  what: string,
): Promise<unknown> => JSON.parse(await printed(ctx, root, args, what))

/** One page of a list, and the path of the page after it. */
export type GhPage = { rows: unknown; next: string | undefined }

/** The same for one page: GitHub names the next one only in the answer's headers. */
export async function ghPage(ctx: Ctx, root: string, path: string, what: string): Promise<GhPage> {
  const answer = await printed(ctx, root, ["api", "--include", path], what)
  const [headers = "", ...body] = answer.split(/\r?\n\r?\n/)
  const next = /<https:\/\/api\.github\.com\/([^>]+)>; rel="next"/.exec(headers)?.[1]
  return { rows: JSON.parse(body.join("\n\n")), next }
}
