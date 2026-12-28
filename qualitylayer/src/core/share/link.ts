// A link to a shared page in what a person pastes, for the server and the App alike.

import { trimEndCharacters } from "../text-boundaries.ts"

const LINK = /^https:\/\/([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)\.shipstatic\.com(?:[/?#]\S*)?$/i
/** ShipStatic's own sites, which hold no shared page. */
const THEIRS = new Set(["api", "www", "my", "docs", "mcp", "screenshots", "status", "blog"])
/** The words of `linkText`, in front of the password. */
const PASSWORD = /(?:^|\s)Password:[ \t]*([^\r\n]+)/i

/** The data block of a page that Share made; `block.ts` reads and writes it. */
export const BUNDLE_TYPE = "application/vnd.qualitylayer.bundle"

export const NOT_A_LINK =
  "This is not a ShipStatic link. Save the page and choose the file instead."

/** The page a link names, or null when it is no link to one. */
export function sharedPageUrl(pasted: string): string | null {
  const label = LINK.exec(pasted.trim())?.[1]?.toLowerCase()
  return label === undefined || THEIRS.has(label) ? null : `https://${label}.shipstatic.com/`
}

/** The name in a link's address, which is what ShipStatic knows it by. */
export const linkId = (url: string): string => new URL(url).hostname.split(".")[0] ?? ""

/** What Share copies for a page with a password; pasted as it is, it opens the page. */
export const linkText = (url: string, password?: string): string =>
  password === undefined ? url : `${url}\nPassword: ${password}`

export type PastedShare = { link: string; password?: string; rest: string }

/** The first shared page in a text, its password when it stands there too, and the words beside them. */
export function sharedIn(text: string): PastedShare | null {
  for (const [found] of text.matchAll(/https:\/\/\S+/g)) {
    const address = trimEndCharacters(found, "),.;")
    const link = sharedPageUrl(address)
    if (link === null) continue
    const said = PASSWORD.exec(text)
    const words = (said ? text.replace(said[0], " ") : text).replace(address, " ")
    const password = said?.[1]?.trim()
    return { link, ...(password ? { password } : {}), rest: words.replace(/\s+/g, " ").trim() }
  }
  return null
}
