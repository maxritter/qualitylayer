// What Review 1a-1f read from the server: the items from notes, deviations and evidence, the Approve
// choices (no merge), the diff split by task, the person's notes after they sent changes, the
// team's review threads in the Comments panel, and what Shipped shows.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdirSync, symlinkSync } from "node:fs"
import { delimiter, join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import type { Comment } from "../../src/core/gate/comments.ts"
import { readGate } from "../../src/core/gate/gate.ts"
import type { Item } from "../../src/core/items.ts"
import type { ChangesRequested } from "../../src/core/review/notes.ts"
import type { ReviewDetail } from "../../src/core/review/summary.ts"
import { readShipRecord } from "../../src/core/ship/choice.ts"
import type { ShippedFacts } from "../../src/core/ship/shipped.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { locate, type TaskDetail } from "../../src/server/api.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { admitted } from "../helpers/admission.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { displayedGate } from "../helpers/gateSnapshot.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { ensureBuilt, type TmpRepo } from "../helpers/tmpRepo.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41996
const BASE = `http://127.0.0.1:${PORT}`
const PROBLEM = "add a --version flag to the cli"
// A one-pixel PNG: the evidence the judge saved.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

type Detail = {
  gate: TaskDetail["gate"]
  id: string
  stage: string
  dir: string
  items: Item[]
  comments: Comment[]
  review: ReviewDetail | null
  reviewApproval?: TaskDetail["reviewApproval"]
  timeline?: { notes: { task: string | null; text: string; kind: string }[] } | null
  openItems?: number
  changesRequested?: ChangesRequested | null
  shipped?: ShippedFacts | null
}

type Ship = {
  phase?: string
  instructions?: string
  ship_choice?: string
  pull_request?: string
  pull_request_error?: string
  pull_request_commands?: string[]
}

type World = {
  repo: TmpRepo
  ctx: Ctx
  id: string
  dir: string
  tools: string
  call: (path: string, init?: RequestInit) => Promise<Response>
}

/** A PATH with git and no gh, or with the scripted gh in front. */
function pathWith(tools: string, withGh: boolean): string {
  const bin = join(tools, withGh ? "with-gh" : "no-gh")
  mkdirSync(bin, { recursive: true })
  const git = Bun.which("git") ?? "/usr/bin/git"
  try {
    symlinkSync(git, join(bin, "git"))
  } catch {
    // already linked
  }
  return withGh ? `${join(tools, "gh-bin")}${delimiter}${bin}` : bin
}

const GH = (dir: string, slow = false) => `#!/bin/sh
echo "$*" >> "${dir}/gh-calls.txt"
if [ "$1 $2" = "pr create" ]; then
  ${slow ? "sleep 2" : ":"}
  while [ $# -gt 0 ]; do
    if [ "$1" = "--body-file" ]; then /bin/cp "$2" "${dir}/body.md"; fi
    shift
  done
  /usr/bin/touch "${dir}/created"
  echo "https://github.com/acme/web/pull/412"
  exit 0
fi
if [ "$1 $2" = "pr view" ]; then
  if [ -f "${dir}/created" ]; then
    echo '{"number":412,"title":"Add a version flag","url":"https://github.com/acme/web/pull/412","state":"OPEN","isDraft":false,"headRefName":"feature","statusCheckRollup":[]}'
    exit 0
  fi
  exit 1
fi
exit 1
`

/**
 * The built task of a world, the same for every world that starts on the same branch and folder
 * setting: built once, restored from its copy after that.
 */
function builtTask(started: string, ignored: boolean): Promise<TmpRepo> {
  return cachedRepo(`world:${started}:${ignored}`, async (fresh) => {
    if (started !== "main") await fresh.git(["switch", "--quiet", "-c", started])
    if (ignored) {
      await Bun.write(join(fresh.repo, ".gitignore"), "docs/plans/\n")
      await fresh.git(["add", ".gitignore"])
      await fresh.git(["commit", "--quiet", "-m", "ignore the plan folder"])
    }
    await runAgent(fresh, PROBLEM, {
      build: true,
      gate: (t) => (t === "final" ? "leave" : "approve"),
    })
  })
}

async function world(options: {
  gh: boolean
  gate: "leave" | "external"
  /** The plan folder is ignored: local mode, where no build commit ticks a task. */
  ignored?: boolean
  /** gh takes two seconds to open the pull request. */
  slowGh?: boolean
  /** No remote to push to. */
  noOrigin?: boolean
  /** The branch the task starts on: `feature` unless a test is about the base branch (`main`). */
  branch?: string
}): Promise<World> {
  // A pull request needs a branch of its own: the task starts on one, as a person's would.
  const repo = await builtTask(options.branch ?? "feature", options.ignored === true)
  const tools = join(repo.root, "tools")
  mkdirSync(join(tools, "gh-bin"), { recursive: true })
  await Bun.write(join(tools, "gh-bin", "gh"), GH(tools, options.slowGh === true))
  chmodSync(join(tools, "gh-bin", "gh"), 0o755)
  const path = pathWith(tools, options.gh)
  // A remote to push to, and another session's commit on the branch.
  if (options.noOrigin !== true) {
    await repo.git(["init", "--bare", "--quiet", join(repo.root, "remote.git")])
    await repo.git(["remote", "add", "origin", join(repo.root, "remote.git")])
    // The approval is asked again now that there is a remote: the question names where a push goes.
    await repo.run(["gate", "open", "final"])
  }
  await Bun.write(join(repo.repo, "site", "Tour.tsx"), "export const tour = 1\n")
  await repo.git(["add", "site"])
  await repo.git(["commit", "--quiet", "-m", "tour: another session"])

  const given = realCtx({
    // The temp repo's generic gh stub must not shadow this test's gh/no-gh fixture.
    env: { ...repo.env, PATH: path },
    cwd: repo.repo,
  })
  // The server answers from the git cache it starts with (serve.ts). No file watcher runs here, so
  // only what HEAD, the refs and the index decide is kept; the working tree is asked every time.
  const ctx: Ctx = { ...given, git: cachingGit(given, { trees: false }) }
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const call = (route: string, init: RequestInit = {}) =>
    handle(
      new Request(`${BASE}${route}`, {
        ...init,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as {
    tasks: { id: string; dir: string }[]
  }
  return {
    repo,
    ctx,
    call,
    tools,
    id: encodeURIComponent(listed.tasks[0]?.id ?? ""),
    dir: listed.tasks[0]?.dir ?? "",
  }
}

const detail = async (w: World): Promise<Detail> =>
  ((await (await w.call(`/api/tasks/${w.id}`)).json()) as { task: Detail }).task

const put = (w: World, comments: unknown[]) =>
  w.call(`/api/tasks/${w.id}/comments`, {
    method: "PUT",
    body: JSON.stringify({ doc: "final", comments }),
  })

const gate = async (w: World, body: Record<string, unknown>) =>
  w.call(`/api/tasks/${w.id}/gate`, {
    method: "POST",
    body: JSON.stringify({ ...displayedGate(await detail(w)), ...body }),
  })

/** The judge's note, the agent's own decision and a screenshot citing the point of Done it proves. */
async function addEvidence(w: World): Promise<void> {
  const verify = join(w.dir, "agents/03-verify.md")
  let text = await Bun.file(verify).text()
  text = text.replace(
    "- [PASS] review:",
    "- [NOTE] review: The usage line is not shown for an unknown flag\n- [PASS] review:",
  )
  text = text.replace(
    "- [PASS] done 1: the flag printed the version and exited 0",
    "- [PASS] done 1: the flag printed the version and exited 0 — `evidence/it1-screen.png`",
  )
  text = text.replace(
    "- `evidence/it1-version.txt` — the flag on the built binary",
    "- `evidence/it1-screen.png` — the flag at 1280 px",
  )
  await Bun.write(verify, text)
  const implement = join(w.dir, "agents", "02-implement.md")
  await Bun.write(
    implement,
    appendToSection(
      await Bun.file(implement).text(),
      "Notes",
      "- T2 (tactical): printed through the existing writer",
    ),
  )
  await Bun.write(join(w.dir, "evidence", "it1-screen.png"), PNG)
  // The judge read that note: its passing review covers the scope as it now stands.
  const { resolveRepo } = await import("../../src/core/paths.ts")
  const { listTasks, loadTask } = await import("../../src/core/task/store.ts")
  const { verificationContextRevision } = await import("../../src/core/verification.ts")
  const found = await resolveRepo(w.ctx)
  if (!found.ok) throw new Error(found.error.message)
  const row = (await listTasks(w.ctx, found.data))[0]
  const task = row ? await loadTask(w.ctx, found.data, row.slug) : null
  if (!task) throw new Error("Missing fixture task")
  const receipt = join(task.runtimeDir, "verification.json")
  const assignment = JSON.parse(await Bun.file(receipt).text())
  await Bun.write(
    receipt,
    `${JSON.stringify({ ...assignment, context: await verificationContextRevision(w.ctx, task) })}\n`,
  )
}

beforeAll(async () => {
  await ensureBuilt()
  // The three built tasks the worlds start from, built side by side: a build waits on its own
  // processes, so three take as long as one. Each world then restores a copy.
  const built = await Promise.all([
    builtTask("feature", false),
    builtTask("feature", true),
    builtTask("main", false),
  ])
  for (const task of built) task.cleanup()
}, 120_000)

test("the person's approval saves even when verification has no readable iteration", async () => {
  const w = await world({ gh: true, gate: "leave" })
  try {
    const verify = join(w.dir, "agents/03-verify.md")
    await Bun.write(
      verify,
      (await Bun.file(verify).text()).replace(/^### Iteration /gm, "### Recorded result "),
    )
    const task = await detail(w)
    expect(task.stage).toBe("verify")
    expect(task.gate?.decision).toBe("pending")
    expect(task.review).toBeNull()
    expect(task.reviewApproval?.pullRequest).toEqual({ ok: true, reason: null })
    expect(task.reviewApproval?.branch).toBe("feature")
    expect(await w.repo.git(["ls-remote", "--heads", "origin"])).toBe("")
    // The approval is the person's to give and is never refused for the state of the record
    // (Max, 10 November 2026); the page went on saying that no review could be read.
    const reply = await gate(w, { decision: "approved", ship: "pull-request" })
    expect(reply.status).toBe(200)
    const after = await detail(w)
    expect(after.gate?.decision === "approved" || after.stage === "shipped").toBe(true)
  } finally {
    w.repo.cleanup()
  }
}, 240_000)

describe("a change that waits for review, on a machine without gh", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: false, gate: "leave" })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("Look at the result names the point of Done its screenshot proves", async () => {
    const task = await detail(w)
    const result = task.items.find((i) => i.kind === "result")
    expect(result?.media).toMatchObject({ kind: "screenshot", name: "it1-screen.png" })
    const proves = (result?.media as { proves?: { n: number; point: string }[] } | undefined)
      ?.proves
    expect(proves?.[0]?.n).toBe(1)
    expect(proves?.[0]?.point.length).toBeGreaterThan(3)
  })

  test("the agent's own decisions are plain lines of the page: no item to answer, no Fine or Ask why, and none counted under Needs you", async () => {
    const task = await detail(w)
    expect(task.items.filter((i) => i.kind === "deviation")).toEqual([])
    expect(task.timeline?.notes).toContainEqual(
      expect.objectContaining({ task: "T2", text: "printed through the existing writer" }),
    )
    const asking = task.items.filter((i) => i.what.includes("existing writer"))
    expect(asking).toHaveLength(0)
  })

  test("the Approve choices: a pull request needs gh and says why it is off, the commands are text, there is no merge", async () => {
    const approve = (await detail(w)).review?.approve
    expect(approve?.pullRequest).toEqual({ ok: false, reason: "gh is not installed here" })
    expect(approve?.commands.length).toBe(2)
    expect(approve?.text).toBe(approve?.commands.join("\n"))
    expect(approve?.text).toContain("git push -u origin")
    expect(JSON.stringify(approve).toLowerCase()).not.toContain("merge")
  })

  test("the workflow change inventory includes its built files", async () => {
    const reply = (await (await w.call(`/api/tasks/${w.id}/changes`)).json()) as {
      changes: { files: { path: string }[] }
    }
    expect(reply.changes.files.some((file) => file.path.startsWith("src/built"))).toBe(true)
  })

  test("opening the task reads no whole-change patches; the changes request supplies those separately", async () => {
    const run = w.ctx.git.run.bind(w.ctx.git)
    const patches: string[][] = []
    w.ctx.git.run = async (cwd, args) => {
      const paths = args.slice(args.indexOf("--") + 1)
      const planOnly = args.includes("--") && paths.every((p) => p.startsWith("docs/plans/"))
      if (
        (args[0] === "diff" || args[0] === "diff-index") &&
        !planOnly &&
        // The pass rule lists the names of the task's own uncommitted files; names are not patches.
        !args.includes("--name-only") &&
        (args.includes("--no-ext-diff") || args.includes("--numstat"))
      )
        patches.push(args)
      return run(cwd, args)
    }
    try {
      const task = await detail(w)
      expect(task.review).not.toBeNull()
      expect(task.review?.byTask).toBeUndefined()
      expect(task.review?.codeHealth).toBeUndefined()
      expect(patches).toEqual([])
    } finally {
      w.ctx.git.run = run
    }
  })

  test("a team thread on the change and a thread of your own show in the Comments panel's list", async () => {
    const said = await w.call(`/api/tasks/${w.id}/review`, {
      method: "POST",
      body: JSON.stringify({
        t: "thread",
        anchor: { kind: "doneMeans", id: "1" },
        text: "Is 1 enough?",
      }),
    })
    expect(said.status).toBe(200)
    const task = await detail(w)
    const row = task.comments.find((c) => c.thread !== undefined)
    expect(row).toMatchObject({
      doc: "final",
      quote: "Done 1",
      remark: "Is 1 enough?",
      thread: { state: "open" },
    })
    // Resolved, so the agent's next step is the fix and not a triage of this thread.
    await w.call(`/api/tasks/${w.id}/review`, {
      method: "POST",
      body: JSON.stringify({ t: "resolve", thread: row?.thread?.id }),
    })
  })

  test("explicit feedback sends a Fix it as a note the agent takes up, then does", async () => {
    const before = await detail(w)
    const found = before.items.find((i) => i.kind === "found")
    await put(w, [{ remark: "", item: found?.id, kind: "fix" }])
    const sent = await gate(w, { decision: "changes" })
    expect(((await sent.json()) as { decision: string }).decision).toBe("changes")

    const task = await detail(w)
    expect(task.changesRequested?.notes).toEqual([
      expect.objectContaining({
        label: "Fix it",
        what: "The usage line is not shown for an unknown flag",
        state: "sent",
        item: found?.id,
      }),
    ])

    // `brief verify` settles the changes decision; the Fix-it note stays readable until resolved.
    const handed = await w.repo.run(["brief", "verify"])
    expect(handed.json.ok).toBe(true)
    expect(["sent", "picked"]).toContain((await detail(w)).changesRequested?.notes[0]?.state ?? "")

    // It writes back what it did, naming the commit.
    const id = (await detail(w)).changesRequested?.notes[0]?.id ?? ""
    await w.repo.run(["comments", "resolve", id, "--answer", "Printed the usage line in 7c1e02a"])
    const done = (await detail(w)).changesRequested?.notes[0]
    expect(done).toMatchObject({ state: "done", commit: "7c1e02a" })
  })
})

describe("Approve and open a pull request", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave" })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("pushes the branch, excludes unowned files from its description and records the completed approval", async () => {
    expect((await detail(w)).review?.approve?.pullRequest).toEqual({ ok: true, reason: null })
    // Nothing is pushed or opened by itself: the branch reaches the remote only with the click.
    expect(await w.repo.git(["ls-remote", "--heads", "origin"])).toBe("")
    const reply = await gate(w, { decision: "approved", ship: "pull-request" })
    const body = (await reply.json()) as { decision?: string; pr?: { number: number; url: string } }
    expect(body.decision).toBe("approved")
    expect(body.pr).toMatchObject({ number: 412, url: "https://github.com/acme/web/pull/412" })

    const description = await Bun.file(join(w.tools, "body.md")).text()
    expect(description).toStartWith("## Why\n")
    expect(description).not.toContain("site/Tour.tsx")
    const calls = await Bun.file(join(w.tools, "gh-calls.txt")).text()
    // QualityLayer never merges: no `gh pr merge` call (the read asks for `mergedAt`, which says whether someone did).
    expect(calls).not.toMatch(/\bmerge\b/)
    // The branch is on the remote.
    expect(await w.repo.git(["ls-remote", "--heads", "origin"])).toContain("refs/heads/feature")

    // The agent's ship applies the approval; asked again, it has nothing more to land.
    const first = await w.repo.run(["ship"])
    // The ship step is told what the person chose: the pull request is open.
    expect(first.json).toMatchObject({
      phase: "ship",
      ship_choice: "pull-request",
      pull_request: "https://github.com/acme/web/pull/412",
    })
    // The approval pushed the same closing commit that is on the local branch.
    expect((await w.repo.git(["ls-remote", "--heads", "origin", "feature"])).split(/\s/)[0]).toBe(
      await w.repo.git(["rev-parse", "HEAD"]),
    )
    await w.repo.run(["ship"])
    const task = await detail(w)
    expect(task.stage).toBe("shipped")
    expect(task.shipped).toMatchObject({
      choice: "pull-request",
      pr: { number: 412 },
      decided: { fixes: 0 },
      cost: { usd: 0 },
    })
    expect(task.shipped?.approvedAt).toBeGreaterThan(0)
    // Home's list of shipped work says how it closed.
    const listed = (await (await w.call("/api/tasks")).json()) as {
      tasks: { closing?: { how?: string } | null }[]
    }
    expect(listed.tasks[0]?.closing?.how).toBe("PR #412")
  })
})

describe("Approve and open a pull request, while the agent's next step is already running", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave", slowGh: true, ignored: true })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("local mode keeps the built files", async () => {
    const reply = (await (await w.call(`/api/tasks/${w.id}/changes`)).json()) as {
      changes: { files: { path: string }[] }
    }
    expect(reply.changes.files.some((file) => file.path.startsWith("src/built-"))).toBe(true)
  })

  test("the ship step waits for the pull request instead of offering it again, and names no push in local mode", async () => {
    const posting = gate(w, { decision: "approved", ship: "pull-request" })
    // Wait for the durable decision, rather than racing the preceding snapshot GET.
    // Up to 40 s, inside the runner's 60 s: only a hang reaches it, a loaded runner may take its time.
    for (let i = 0; i < 2000; i++) {
      if ((await detail(w)).gate?.decision === "approved") break
      if (i === 1999) throw new Error("The fixture approval was not recorded")
      await Bun.sleep(20)
    }
    const first = (
      await w.repo.run(["ship", "--task", decodeURIComponent(w.id).split("~")[1] ?? ""])
    ).json as Ship
    expect((await posting).status).toBe(200)
    expect(first).toMatchObject({
      phase: "ship",
      ship_choice: "pull-request",
      pull_request: "https://github.com/acme/web/pull/412",
    })
    expect(first.pull_request_error).toBeUndefined()
    expect((await w.repo.git(["ls-remote", "--heads", "origin", "feature"])).split(/\s/)[0]).toBe(
      await w.repo.git(["rev-parse", "HEAD"]),
    )
    expect(first.instructions).toContain("pull_request_error")
  })
})

describe("Approve and open a pull request that cannot be opened", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave", noOrigin: true })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("on another branch than the task's the choice is off and says why", async () => {
    await w.repo.git(["checkout", "--quiet", "-b", "somewhere-else"])
    const off = (await detail(w)).review?.approve?.pullRequest
    expect(off?.ok).toBe(false)
    expect(off?.reason).toContain(
      "This task was started on feature; the checkout is on somewhere-else",
    )
    await w.repo.git(["checkout", "--quiet", "feature"])
    expect((await detail(w)).review?.approve?.pullRequest).toEqual({ ok: true, reason: null })
  })

  test("explicit changes send draft feedback without opening a pull request", async () => {
    const before = await detail(w)
    const found = before.items.find((i) => i.kind === "found")
    await put(w, [{ remark: "", item: found?.id, kind: "fix" }])
    const sent = await gate(w, { decision: "changes" })
    expect(((await sent.json()) as { decision: string }).decision).toBe("changes")
    expect((await detail(w)).changesRequested?.notes.length).toBe(1)
    // No choice stays behind: the approval did not happen.
    const calls = await Bun.file(join(w.tools, "gh-calls.txt"))
      .text()
      .catch(() => "")
    expect(calls).not.toContain("pr create")
  })
})

describe("Approve and open a pull request from the base branch", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave", branch: "main" })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("the choice is off and says why: the task is on the branch a pull request goes into", async () => {
    const off = (await detail(w)).review?.approve?.pullRequest
    expect(off?.ok).toBe(false)
    expect(off?.reason).toContain("on main, the branch a pull request goes into")
  })

  // The person's approval always saves and closes (Max, 10 November 2026). This test asserted a
  // refused approval; what cannot be done is the pull request, and that is what is recorded.
  test("the approval is saved and the task closed; the pull request is not opened, with the reason and the commands, and nothing is pushed", async () => {
    const reply = await gate(w, { decision: "approved", ship: "pull-request" })
    expect(reply.status).toBe(200)
    const body = (await reply.json()) as { decision?: string; prError?: string; pr?: unknown }
    expect(body.decision).toBe("approved")
    expect(body.pr).toBeUndefined()
    const message = body.prError ?? ""
    expect(message).toContain("Approve would push main itself")
    expect(message).toMatch(/git switch -c ql\/\S+/)
    expect(message).toMatch(/git push -u origin ql\/\S+/)
    await approvedWithoutPullRequest(w, "Approve would push main itself")
  })

  test("a second click, with another choice, changes nothing", async () => {
    const reply = await gate(w, { decision: "approved", ship: "commands" })
    expect(((await reply.json()) as { decision: string }).decision).toBe("approved")
    await approvedWithoutPullRequest(w, "Approve would push main itself")
  })
})

/** The approval stands and the task is closed, once; the chosen pull request failed with `reason` and nothing went out. */
async function approvedWithoutPullRequest(w: World, reason: string): Promise<void> {
  const found = await locate(w.ctx, decodeURIComponent(w.id))
  if (!found.ok) throw new Error(found.error.message)
  const { task } = found.data
  expect(task.stage).toBe("shipped")
  expect(await readGate(w.ctx, task)).toMatchObject({
    target: "final",
    decision: "approved",
    by: "cockpit",
    settled: true,
  })
  const record = await readShipRecord(w.ctx, task)
  expect(record).toMatchObject({ choice: "pull-request", state: "failed" })
  expect(record?.error).toContain(reason)
  const events = await readEvents(w.ctx, task)
  expect(
    events.filter((event) => event.event === "gate_decided" && event.target === "final"),
  ).toHaveLength(1)
  expect(events.filter((event) => event.event === "task_shipped")).toHaveLength(1)
  // The reason stays on the task for the page that shows the approval.
  expect((await detail(w)).shipped?.prError).toContain(reason)
  expect(await w.repo.git(["ls-remote", "--heads", "origin"])).toBe("")
  const calls = await Bun.file(join(w.tools, "gh-calls.txt"))
    .text()
    .catch(() => "")
  expect(calls).not.toContain("pr create")
}

describe("Approve and open a pull request from a checkout another session switched to another branch", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave" })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("the approval is saved and the task closed; the pull request fails with the reason, and nothing is pushed", async () => {
    await w.repo.git(["checkout", "--quiet", "-b", "somewhere-else"])
    const reply = await gate(w, { decision: "approved", ship: "pull-request" })
    expect(reply.status).toBe(200)
    const body = (await reply.json()) as { decision?: string; prError?: string; pr?: unknown }
    expect(body.decision).toBe("approved")
    expect(body.pr).toBeUndefined()
    const reason = "This task was started on feature; the checkout is on somewhere-else"
    expect(body.prError).toContain(reason)
    await approvedWithoutPullRequest(w, reason)
    // The agent's ship step is told, with the commands to run by hand.
    const first = (await w.repo.run(["ship"])).json as {
      phase?: string
      pull_request_error?: string
      pull_request_commands?: string[]
    }
    expect(first.phase).toBe("ship")
    expect(first.pull_request_error).toContain(reason)
    expect(first.pull_request_commands?.length).toBe(2)
  })
})

describe("Approve and open a pull request when the push fails", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: true, gate: "leave", noOrigin: true })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("the approval is recorded, the reason is in the reply and stays on the task after a reload, and the ship step is told", async () => {
    const reply = await gate(w, { decision: "approved", ship: "pull-request" })
    const body = (await reply.json()) as { decision?: string; prError?: string; pr?: unknown }
    expect(body.decision).toBe("approved")
    expect(body.pr).toBeUndefined()
    expect(body.prError).toContain("git push failed")
    // A fresh read: the reason is still there, at Review (approve) and later at Shipped.
    expect((await detail(w)).review?.approve?.lastError).toContain("git push failed")

    const first = (await w.repo.run(["ship"])).json as Ship
    expect(first).toMatchObject({ phase: "ship", ship_choice: "pull-request" })
    expect(first.pull_request).toBeUndefined()
    expect(first.pull_request_error).toContain("git push failed")
    // The command to run by hand pushes the commit that was approved, by its id, not the branch tip.
    const approved = (await w.repo.git(["rev-parse", "feature"])).trim()
    expect(first.pull_request_commands?.[0]).toBe(
      `git push origin '${approved}:refs/heads/feature'`,
    )
    expect(first.pull_request_commands?.[1]).toContain("--body-file")
    expect(first.pull_request_commands?.[1]).toContain("--head 'feature'")
    expect((first as { approved_commit?: string }).approved_commit).toBe(approved)
    await w.repo.run(["ship"])
    const task = await detail(w)
    expect(task.stage).toBe("shipped")
    expect(task.shipped).toMatchObject({ choice: "pull-request", pr: null })
    expect(task.shipped?.prError).toContain("git push failed")
  })
})

describe("Copy the git commands", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gh: false, gate: "leave" })
    await addEvidence(w)
  }, 240_000)
  afterAll(() => w?.repo.cleanup())

  test("without gh the commands push, then name where to open it and the description's file", async () => {
    const approve = (await detail(w)).review?.approve
    expect(approve?.commands[0]).toBe("git push -u origin -- 'feature'")
    expect(approve?.commands[1]).toMatch(
      /^# Open a pull request for feature .*records[/\\]pull-request-body\.md$/,
    )
    expect(approve?.commands[1]).not.toContain("gh pr create")
  })

  test("the choice is recorded, so the ship step offers nothing: the person pushes it themselves", async () => {
    const reply = await gate(w, { decision: "approved", ship: "commands" })
    expect(((await reply.json()) as { decision: string }).decision).toBe("approved")
    const first = (await w.repo.run(["ship"])).json as Ship
    expect(first).toMatchObject({ phase: "ship", ship_choice: "commands" })
    expect(first.pull_request).toBeUndefined()
    await w.repo.run(["ship"])
    expect((await detail(w)).shipped).toMatchObject({ choice: "commands", pr: null, prError: null })
  })
})
