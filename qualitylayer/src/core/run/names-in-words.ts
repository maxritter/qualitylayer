// Whether what a person typed names a thing: case, quotation marks and hyphens aside, as whole words.

const plainName = (words: string) =>
  words
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’“”"'`]/g, "")
    .replace(/[\s_-]+/g, " ")
    .trim()

/** Whether the text holds the name, and not as a part of a longer Latin word. */
function holdsName(text: string, name: string): boolean {
  if (name === "") return false
  const joined = (left: string | undefined, right: string | undefined) =>
    /^[a-z0-9]{2}$/.test(`${left ?? ""}${right ?? ""}`)
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1))
    if (!joined(text[at - 1], name[0]) && !joined(name.at(-1), text[at + name.length])) return true
  return false
}

export const mentions = (words: string, name: string): boolean =>
  holdsName(plainName(words), plainName(name))

/** What words must hold: one of each group, and none that makes them a refusal or ask for something else. */
export type Says = { each: readonly (readonly string[])[]; not?: readonly string[] }

export function saysIt(words: string, { each, not = [] }: Says): boolean {
  const holds = (names: readonly string[]) => names.some((name) => mentions(words, name))
  return each.every(holds) && !holds(not)
}

/** The names nothing else goes by. */
export function ownNames(names: readonly string[], others: readonly string[]): string[] {
  const theirs = new Set(others.map(plainName))
  return names.filter((name) => plainName(name) !== "" && !theirs.has(plainName(name)))
}

/** Whether a message names this one: a longer name of another, or one they share, is not its name. */
export function namesIt(
  message: string,
  names: readonly string[],
  others: readonly string[],
): boolean {
  const own = ownNames(names, others).map(plainName)
  const text = others
    .map(plainName)
    .filter((name) => own.some((mine) => name.includes(mine)))
    .sort((a, b) => b.length - a.length)
    .reduce((left, name) => left.replaceAll(name, "\n"), plainName(message))
  return own.some((name) => holdsName(text, name))
}

/** The words of a title before its first number, "PR round" of "PR round 29 Dec 09:05"; null for fewer than two. */
export function shortName(title: string): string | null {
  const words = title.split(/\s+/)
  const at = words.findIndex((word) => /\d/.test(word))
  return at >= 2 ? words.slice(0, at).join(" ") : null
}
