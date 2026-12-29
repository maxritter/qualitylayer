// Which repository a round acts on: the checkout's remotes, and the forge each is on.

import type { Ctx } from "../../ctx.ts"
import { reviewDestination } from "../integrations/review-destination.ts"
import { trimEndCharacters } from "../text-boundaries.ts"
import { bitbucket } from "./round-bitbucket.ts"
import { type Forge, Refusal } from "./round-forge.ts"
import { github } from "./round-github.ts"

/** The repository a remote's address ends in: `owner/name`, for every form git takes. */
const slugOf = (address: string): string =>
  trimEndCharacters(address, "/")
    .replace(/\.git$/, "")
    .split(/[/:\\]/)
    .slice(-2)
    .join("/")

export type Remote = { name: string; repo: string; address: string }

/** The checkout's remotes that read from and push to one repository alone. */
export async function remotesOf(ctx: Ctx, root: string): Promise<Remote[]> {
  const listed = await ctx.git.run(root, ["remote", "-v"], { fresh: true })
  const found = new Map<string, string[]>()
  for (const line of listed.stdout.split("\n")) {
    const [name = "", address] = line.replace(/ \((?:fetch|push)\).*$/, "").split("\t")
    if (address) found.set(name, [...(found.get(name) ?? []), address])
  }
  return [...found].flatMap(([name, addresses]) => {
    const repos = new Set(addresses.map(slugOf))
    return repos.size === 1
      ? [{ name, repo: slugOf(addresses[0] as string), address: addresses[0] as string }]
      : []
  })
}

/** The forge an address is on. Another GitHub than github.com would be read as the public one, so it is refused. */
export function forgeAt(ctx: Ctx, root: string, address: string): Forge {
  const { host } = reviewDestination(address)
  if (host !== "bitbucket.org" && /bitbucket|stash|\/scm\/|:7999\//.test(address))
    return bitbucket(ctx, root)
  if (host.includes(".") && !/(?:^|\.)github\.com(?:-\w+)?$/.test(host))
    throw new Refusal(`Rounds act on github.com and Bitbucket Data Center only, not on ${host}.`)
  return github(ctx, root)
}
