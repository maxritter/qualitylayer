// The smaller findings in a person's words: what a linter reported, and how many there are. Pure: the server and
// the App say the same.

import type { StopFacts } from "./types.ts"

/** `Function with high complexity (count = 32): app` as somebody would say it; `path` where no row names the file. */
export function hintWords(message: string, path = ""): string {
  const [, said = "", name] = /^(.*?)(?: \(count = \d+\))?(?:: (\S+))?$/.exec(message) ?? []
  const lower = said.charAt(0).toLowerCase() + said.slice(1)
  const place = path === "" ? "" : `\`${path}\``
  if (name) return `\`${name}\`${place && ` in ${place}`} is a ${lower}`
  return place === "" ? said : `${place}: ${lower}`
}

/** How many smaller findings there are: the hints that stand together count one by one. */
export const smallerCount = ({ smaller = [] }: Pick<StopFacts, "smaller">): number =>
  smaller.reduce((sum, { what }) => sum + Number(/^(\d+) code health/.exec(what)?.[1] ?? 1), 0)
