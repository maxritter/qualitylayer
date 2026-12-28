// How an approved Plan names the page it was approved with: one front matter field beside the
// approval's digest. It travels with the Plan, so a checkout without the page still knows which one
// it was. Free of imports: the digest code reads it while modules load.

/** `review_page: artifacts/page-plan.html@<digest>`. */
export const PAGE_FIELD = "review_page"

export type PageStamp = { file: string; digest: string }

export const pageStamp = ({ file, digest }: PageStamp): string => `${file}@${digest}`

export function readPageStamp(value: unknown): PageStamp | null {
  const match = typeof value === "string" ? /^(artifacts\/\S+)@([a-f0-9]{64})$/.exec(value) : null
  return match ? { file: match[1] as string, digest: match[2] as string } : null
}

/** After the page the App's frame gets: which version it is, so a decision can name what was read. */
export const versionMark = (digest: string): string => `<!--ql-page:${digest}-->`

/** The version a served page is; only the server's own mark at its very end counts. */
export const shownVersion = (html: string): string | undefined =>
  /<!--ql-page:([a-f0-9]{64})-->$/.exec(html)?.[1]

const UNOPENED = "unopened:"

/** What a decision names when that version did not open and the person read the plain document. */
export const unopenedVersion = (digest: string): string => `${UNOPENED}${digest}`

export const unopenedDigest = (seen: string): string | null =>
  seen.startsWith(UNOPENED) ? seen.slice(UNOPENED.length) : null

const MIXED = "mixed:"

/** What a decision names when that version stood there with words of the person that it does not hold. */
export const mixedVersion = (digest: string): string => `${MIXED}${digest}`

export const mixedDigest = (seen: string): string | null =>
  seen.startsWith(MIXED) ? seen.slice(MIXED.length) : null
