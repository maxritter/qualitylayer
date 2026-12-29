export type ReviewProvider = "github" | "gitlab" | "bitbucket" | "other"
export type ReviewDestination = {
  provider: ReviewProvider
  host: string
  project: string
  web: string | null
}

/** Only browser destinations derived from network Git remotes may leave the app. */
export function reviewDestination(remote: string): ReviewDestination {
  const local: ReviewDestination = { provider: "other", host: "", project: "", web: null }
  const scp = /^(?:[\w.-]+@)?([\w.-]+):([^/\\].*)$/.exec(remote)
  let url: URL
  try {
    url = new URL(scp && !remote.includes("://") ? `ssh://${scp[1]}/${scp[2]}` : remote)
  } catch {
    return local
  }
  if (!["http:", "https:", "ssh:"].includes(url.protocol)) return local
  const host = url.hostname.toLowerCase()
  const prefix = host.split(".")[0]
  const provider =
    prefix === "github" || prefix === "gitlab" || prefix === "bitbucket" ? prefix : "other"
  const parts = url.pathname
    .replace(/\.git\/?$/, "")
    .split("/")
    .filter(Boolean)
  if (
    !host ||
    parts.length < 2 ||
    parts.some((part) => !/^[\w.~%-]+$/.test(part) || /%(?:2f|5c|2e)/i.test(part))
  )
    return local
  const ssh = url.protocol === "ssh:"
  const origin = ssh ? `https://${host}` : url.origin
  const scm = parts.indexOf("scm")
  const dataCenter = provider === "bitbucket" && host !== "bitbucket.org"
  const project = parts.slice(scm >= 0 && dataCenter ? scm + 1 : 0).join("/")
  const web =
    dataCenter && (scm >= 0 || ssh) && project.split("/").length === 2
      ? `${origin}/${[...parts.slice(0, Math.max(0, scm)), "projects", parts.at(-2), "repos", parts.at(-1), "browse"].join("/")}`
      : ssh && provider === "other"
        ? null
        : `${origin}/${parts.join("/")}`
  return { provider, host, project, web }
}

const query = (names: Record<string, string>) => new URLSearchParams(names).toString()

/** The form for a new request in a repository on each host, from its page; null where that page is not known. */
const FORMS: Record<ReviewProvider, (web: string, branch: string, into: string) => string | null> =
  {
    github: (web, branch, into) =>
      `${web}/compare/${encodeURIComponent(into)}...${encodeURIComponent(branch)}?expand=1`,
    gitlab: (web, branch, into) =>
      `${web}/-/merge_requests/new?${query({ "merge_request[source_branch]": branch, "merge_request[target_branch]": into })}`,
    bitbucket: (web, branch, into) => {
      if (web.startsWith("https://bitbucket.org/"))
        return `${web}/pull-requests/new?${query({ source: branch, dest: into })}`
      const ends = { sourceBranch: `refs/heads/${branch}`, targetBranch: `refs/heads/${into}` }
      return web.endsWith("/browse")
        ? `${web.replace(/browse$/, "pull-requests")}?create&${query(ends)}`
        : null
    },
    other: () => null,
  }

/**
 * The host's own form for a new request with this branch filled in, or the repository's page where the
 * address of that form is not certain. Opening it creates nothing.
 */
export function requestForm(
  { provider, web }: ReviewDestination,
  branch: string,
  into: string,
): string | null {
  if (web === null || branch === "" || into === "") return web
  return FORMS[provider](web, branch, into) ?? web
}
