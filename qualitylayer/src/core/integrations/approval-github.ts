import type { Ctx } from "../../ctx.ts"
import { writePermission } from "../review/review-only-source.ts"
import { exec, json, list, type Sent, str } from "./approval-store.ts"

export type Review = {
  id: string
  login: string
  state: string
  commit: string
  url: string
}

export type Read = {
  /** Still open there: a closed or merged request brings no approval. */
  open: boolean
  head: string
  reviews: Review[]
  /** Null while GitHub cannot say. */
  permission: (login: string) => Promise<"write" | "none" | null>
}

// One query for what an approval needs: the state, the head, and each review with its commit and link,
// the newest hundred first.
const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!, $before: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      state headRefOid
      reviews(last: 100, before: $before) {
        pageInfo { hasPreviousPage startCursor }
        nodes { id state url commit { oid } author { login } }
      }
    }
  }
}`

const nodes = (value: unknown): Record<string, unknown>[] =>
  list((value as Record<string, unknown> | null | undefined)?.nodes)

type Page = Record<string, unknown> & { reviews: { pageInfo?: Record<string, unknown> } }

async function readPage(
  ctx: Ctx,
  root: string,
  at: { repo: string; number: number; before: string | null },
): Promise<Page | null> {
  const [owner, name] = at.repo.split("/")
  const answer = json(
    await exec(ctx, root, [
      "gh",
      "api",
      "graphql",
      "-f",
      `query=${PR_QUERY}`,
      "-f",
      `owner=${owner ?? ""}`,
      "-f",
      `name=${name ?? ""}`,
      "-F",
      `number=${at.number}`,
      ...(at.before === null ? [] : ["-f", `before=${at.before}`]),
    ]),
  ) as { data?: { repository?: { pullRequest?: Page | null } } } | null
  return answer?.data?.repository?.pullRequest ?? null
}

/** The pull request with every review on it, oldest first; null when a page could not be read. */
export async function readGitHub(
  ctx: Ctx,
  root: string,
  sent: Sent & { url: string; number: number },
): Promise<Read | null> {
  const repo = sent.url.match(/github\.com\/([^/]+\/[^/]+)\/pull\//)?.[1] ?? ""
  const reviews: Record<string, unknown>[] = []
  let before: string | null = null
  let pr: Page | null
  do {
    pr = await readPage(ctx, root, { repo, number: sent.number, before })
    if (pr === null) return null
    reviews.unshift(...nodes(pr.reviews))
    const page: Record<string, unknown> = pr.reviews?.pageInfo ?? {}
    before = page.hasPreviousPage === true ? str(page.startCursor) : null
  } while (before)
  return {
    open: str(pr.state) === "OPEN",
    head: str(pr.headRefOid),
    reviews: reviews.map((r) => ({
      id: str(r.id),
      login: str((r.author as Record<string, unknown> | undefined)?.login),
      state: str(r.state),
      commit: str((r.commit as Record<string, unknown> | undefined)?.oid),
      url: str(r.url) || sent.url,
    })),
    permission: (login) => writePermission(ctx, root, repo, login),
  }
}
