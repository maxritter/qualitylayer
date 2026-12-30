// A pull request by its address: which host it is on, what reads it here, and how it is named. Nothing
// touches the machine, so the App reads this module too.

/** Whether this is a request on GitHub, which `gh` reads. */
export const readByGh = (url: string): boolean =>
  /^https:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+\/pull\/\d+\/?$/.test(url)

const BITBUCKET =
  /^https:\/\/[^\s/]+\/(?:[^\s/]+\/)*(projects|users)\/([^\s/]+)\/repos\/([^\s/]+)\/pull-requests\/(\d+)\/?$/

/** The repository and number of a request on Bitbucket Data Center, which `bkt` reads; null for another address. */
export function bitbucketPlace(url: string): { repo: string; number: number } | null {
  const [, kind, owner, name, number] = BITBUCKET.exec(url) ?? []
  if (number === undefined) return null
  return { repo: `${kind === "users" ? "~" : ""}${owner}/${name}`, number: Number(number) }
}

/** Where the pull request is read on the web, as its links name it. */
export function forgeNameOf(url: string): string {
  if (/bitbucket/i.test(url) || bitbucketPlace(url) !== null) return "Bitbucket"
  if (/gitlab/i.test(url)) return "GitLab"
  return url === "" || readByGh(url) ? "GitHub" : (URL.parse(url)?.host ?? "its host")
}

/** Why a request is not followed on this computer, and what would make it so. */
export function notFollowedWords(url: string): string {
  const where = forgeNameOf(url)
  const what = `This pull request is not followed here: its checks, comments and merge show only on ${where}.`
  const tool = url === "" || readByGh(url) ? "gh" : bitbucketPlace(url) === null ? null : "bkt"
  return tool === null
    ? `${what} QualityLayer follows GitHub and Bitbucket Data Center.`
    : `${what} To follow it, install \`${tool}\` on this computer and sign in with \`${tool} auth login\`.`
}

/** A request nobody reads here, said to the agent and the person. */
export const unreadWords = (url: string): string =>
  `The pull request is at ${url}. ${notFollowedWords(url)}`

/** "acme/web #12": a request named beside another one. */
export function requestName(url: string, number: number | null): string {
  const repo =
    bitbucketPlace(url)?.repo ?? URL.parse(url)?.pathname.split("/").slice(1, 3).join("/") ?? url
  return number === null ? repo : `${repo} #${number}`
}

/** "Pull request #12"; without its number while its host has not said it. */
export const numberedName = (number: number | null): string =>
  number === null ? "Pull request" : `Pull request #${number}`
