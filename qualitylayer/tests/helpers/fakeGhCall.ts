// What the scripted `gh` (fakeGh.ts) does with one call: the state folder and the arguments in, an
// exit code and what it prints out. The script on PATH runs this in its own process; a test that
// would otherwise start thousands of them runs it in the test's process (`FakeGh.inProcess`).

import { execFileSync } from "node:child_process"
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"

export function fakeGhCall(
  dir: string,
  url: string,
  args: string[],
  cwd: string = process.cwd(),
): { code: number; out: string; err?: string } {
  appendFileSync(`${dir}/calls.jsonl`, `${JSON.stringify(args)}\n`)
  const read = (name: string) => JSON.parse(readFileSync(`${dir}/${name}`, "utf8"))
  const query = (args.find((a) => a.startsWith("query=")) ?? "").slice(6)
  const printed = (value: unknown) => ({ code: 0, out: JSON.stringify(value) })
  if (args[0] === "pr" && args[1] === "create") {
    writeFileSync(`${dir}/created`, "")
    // The pull request opens from what the remote holds now: its branches, as GitHub would see them.
    let heads = ""
    try {
      heads = execFileSync("git", ["ls-remote", "--heads", "origin"], { cwd, encoding: "utf8" })
      writeFileSync(`${dir}/created-remote`, heads)
    } catch {}
    const file = args[args.indexOf("--body-file") + 1]
    if (file) writeFileSync(`${dir}/body.md`, readFileSync(file, "utf8"))
    if (!existsSync(`${dir}/pr.json`)) {
      const pull = read("pr-default.json")
      const pushed = heads.split("\n").find((row) => row.endsWith(`refs/heads/${pull.headRefName}`))
      const headRefOid = pushed?.split("\t")[0] ?? pull.headRefOid
      writeFileSync(`${dir}/pr.json`, JSON.stringify({ ...pull, headRefOid }))
    }
    // As gh 2.108 answers: the address goes to stdout once GitHub made the request, also when asking
    // the reviewers failed after it and gh exits with 1.
    const odd = existsSync(`${dir}/odd.json`) ? read("odd.json") : {}
    if (odd.create === "silent") return { code: 0, out: "" }
    if (odd.create === "reviewers-fail")
      return { code: 1, out: url, err: `pull request create failed: ${odd.why}` }
    return { code: 0, out: url }
  }
  // The person is signed in.
  if (args[0] === "api" && args[1] === "user") return { code: 0, out: "max-r" }
  if (args[0] === "pr" && args[1] === "edit") return { code: 0, out: "" }
  if (
    args[0] === "pr" &&
    args[1] === "view" &&
    existsSync(`${dir}/odd.json`) &&
    read("odd.json").hidden
  )
    return { code: 1, out: "", err: "GraphQL: Could not resolve to a PullRequest" }
  if (args[0] === "pr" && args[1] === "view")
    return existsSync(`${dir}/pr.json`)
      ? printed({
          // The description it was opened with, until a test says it was edited on GitHub.
          body: existsSync(`${dir}/body.md`) ? readFileSync(`${dir}/body.md`, "utf8") : "",
          ...read("pr.json"),
        })
      : { code: 1, out: "" }
  if (
    args[0] === "api" &&
    args[1] === "graphql" &&
    query.includes("addPullRequestReviewThreadReply")
  )
    return printed({
      data: { addPullRequestReviewThreadReply: { comment: { id: `C-mine-${Date.now()}` } } },
    })
  if (args[0] === "api" && args[1] === "graphql") {
    // The pull request's comments and review texts, outside the code threads, in the same answer.
    const remarks: {
      id: string
      by: string
      body: string
      review?: boolean
      mine?: boolean
      minimized?: boolean
      at?: string
      bot?: boolean
    }[] = existsSync(`${dir}/remarks.json`) ? read("remarks.json") : []
    const node = (r: (typeof remarks)[number]) => ({
      id: r.id,
      author: { login: r.by, __typename: r.bot === true ? "Bot" : "User" },
      body: r.body,
      url: `${url}#issuecomment-${r.id}`,
      createdAt: r.at ?? "2025-09-16T05:00:00Z",
      viewerDidAuthor: r.mine === true,
      isMinimized: r.minimized === true,
    })
    const threads: {
      id: string
      isResolved?: boolean
      path?: string
      line?: number | null
      comments: {
        id: string
        by: string
        body: string
        at?: string
        mine?: boolean
        bot?: boolean
      }[]
    }[] = existsSync(`${dir}/threads.json`) ? read("threads.json") : []
    return printed({
      data: {
        repository: {
          pullRequest: {
            comments: { nodes: remarks.filter((r) => r.review !== true).map(node) },
            reviews: { nodes: remarks.filter((r) => r.review === true).map(node) },
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: threads.map((t) => ({
                id: t.id,
                isResolved: t.isResolved === true,
                path: t.path ?? "src/a.ts",
                line: t.line ?? 3,
                comments: {
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: t.comments.map((c) => ({
                    id: c.id,
                    author: { login: c.by, __typename: c.bot === true ? "Bot" : "User" },
                    body: c.body,
                    createdAt: c.at ?? "2025-09-16T05:00:00Z",
                    url: `${url}#discussion_${c.id}`,
                    viewerDidAuthor: c.mine === true,
                  })),
                },
              })),
            },
          },
        },
      },
    })
  }
  // A collaborator's permission, as `gh api …/permission --jq .permission` prints it: everyone writes
  // unless `permissions.json` names them ("read", "none", …). "404" is GitHub's answer for no such
  // collaborator, as gh prints it; "failing" is a lookup gh cannot answer (403, network).
  const permission = /^repos\/[^/]+\/[^/]+\/collaborators\/([^/]+)\/permission$/.exec(args[1] ?? "")
  if (args[0] === "api" && permission !== null) {
    const login = permission[1] as string
    const known: Record<string, string> = existsSync(`${dir}/permissions.json`)
      ? read("permissions.json")
      : {}
    const level = known[login] ?? "write"
    if (level === "404") return { code: 1, out: "", err: "gh: Not Found (HTTP 404)" }
    if (level === "failing")
      return { code: 1, out: "", err: "gh: Resource not accessible by integration (HTTP 403)" }
    return {
      code: 0,
      out: args.includes("--jq") ? level : JSON.stringify({ permission: level }),
    }
  }
  if (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/check-runs\/\d+$/.test(args[1] ?? "")) {
    const id = (args[1] ?? "").split("/").pop()
    const file = `${dir}/check-run-${id}.json`
    return existsSync(file)
      ? printed({ output: read(`check-run-${id}.json`) })
      : { code: 1, out: "" }
  }
  if (args[0] === "run" && args[1] === "view")
    return {
      code: 0,
      out: existsSync(`${dir}/run-log.txt`)
        ? readFileSync(`${dir}/run-log.txt`, "utf8")
        : "FAIL tests/cli/wait.test.ts\nan unbound shell waiter did not refresh the heartbeat",
    }
  return { code: 1, out: "" }
}
