// Opening the pull request of a task against a scripted `gh`: the body goes out as the Verify
// document exports it, in one `gh pr create --body-file`, with no pictures; a team share adds one
// line naming where the review can be opened. The `gh` is a shell script that keeps the body
// file's text at each call; nothing reaches GitHub, the network or the real HOME.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { bodyFilePath } from "../../src/core/ship/pr-body.ts"
import { createPullRequest } from "../../src/core/ship/pull-request.ts"
import { pushTarget } from "../../src/core/ship/push-target.ts"
import type { Ctx } from "../../src/ctx.ts"
import { walkWorld, writeAgentVerify } from "../helpers/verifyRecords.ts"

const URL = "https://github.com/acme/web/pull/7"

let root = ""

/**
 * Keeps every call; for `pr create` and `pr edit` also the text of the body file as it stood then.
 * `pr view` finds nothing until a pull request was created, and `pr edit` fails when `edit-fails` exists.
 */
const GH = (dir: string) => `#!/bin/sh
n=$(ls "${dir}/calls" | wc -l | tr -d ' ')
file="${dir}/calls/$n.txt"
echo "$*" > "$file"
prev=""
for a in "$@"; do
  if [ "$prev" = "--body-file" ]; then
    # The task's folder lives in memory: its writes are mirrored under mirror/ with the same path.
    [ -f "$a" ] || a="${dir}/mirror$a"
    echo "---" >> "$file"; cat "$a" >> "$file"
  fi
  prev="$a"
done
case "$1 $2" in
  "pr create") touch "${dir}/created"; echo "${URL}"; exit 0 ;;
  "pr edit")
    if [ -f "${dir}/edit-fails" ]; then echo "GraphQL: not allowed" >&2; exit 1; fi
    exit 0 ;;
  "pr view")
    if [ -f "${dir}/created" ]; then
      echo '{"number":7,"title":"A change","url":"${URL}","state":"OPEN","isDraft":false,"headRefName":"feature","statusCheckRollup":[]}'
      exit 0
    fi
    exit 1 ;;
esac
exit 1
`

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "qualitylayer-pr-create-"))
  await mkdir(join(root, "bin"), { recursive: true })
  await Bun.write(join(root, "bin", "gh"), GH(root))
  await chmod(join(root, "bin", "gh"), 0o755)
  // The push runs as the person's own git: this one only keeps what it was asked to push.
  const git = `#!/bin/sh\n[ "$1" = push ] && echo "$*" >> "${root}/pushed"\nexit 0\n`
  await Bun.write(join(root, "bin", "git"), git)
  await chmod(join(root, "bin", "git"), 0o755)
})

afterAll(async () => {
  if (root !== "") await rm(root, { recursive: true, force: true })
})

beforeEach(async () => {
  await rm(join(root, "mirror"), { recursive: true, force: true })
  await rm(join(root, "calls"), { recursive: true, force: true })
  await mkdir(join(root, "calls"), { recursive: true })
  await rm(join(root, "created"), { force: true })
  await rm(join(root, "pushed"), { force: true })
  await rm(join(root, "edit-fails"), { force: true })
})

/** The calls that wrote a body: `gh pr create` and `gh pr edit`, each with its arguments and the body's text. */
async function bodyCalls(): Promise<{ args: string; body: string }[]> {
  const out: { args: string; body: string }[] = []
  for (let n = 0; ; n++) {
    const file = Bun.file(join(root, "calls", `${n}.txt`))
    if (!(await file.exists())) break
    const [args = "", ...rest] = (await file.text()).split("\n---\n")
    if (/^pr (create|edit)\b/.test(args))
      out.push({ args: args.trim(), body: rest.join("\n---\n") })
  }
  return out
}

/** A task in Verify, the person's to review, with its description written, as a checkout on its branch would see it. */
async function world() {
  const w = await walkWorld()
  await writeAgentVerify(w)
  const task = { ...w.task, repoRoot: root, branch: "feature" }
  const ctx: Ctx = {
    ...w.ctx,
    fs: {
      ...w.ctx.fs,
      writeFile: async (path, text) => {
        await w.ctx.fs.writeFile(path, text)
        await Bun.write(join(root, "mirror", path), text)
      },
    },
    env: {
      cwd: w.ctx.env.cwd,
      get: (name) =>
        name === "PATH"
          ? `${join(root, "bin")}:${process.env.PATH ?? "/usr/bin:/bin"}`
          : name === "HOME"
            ? root
            : w.ctx.env.get(name),
    },
    git: {
      ...w.ctx.git,
      run: async (_cwd, args) =>
        args[0] === "branch" && args[1] === "--show-current"
          ? { code: 0, stdout: "feature\n", stderr: "" }
          : { code: 0, stdout: "", stderr: "" },
    },
  }
  return { ctx, task, w }
}

const APPROVED = "a".repeat(40)
const LATER = "b".repeat(40)

/** The approval as the person gave it: this commit, to where the push goes now. */
const shown = async (ctx: Ctx, head: string | undefined = APPROVED) => ({
  head,
  to: (await pushTarget(ctx, root)).id,
})

/** The world with git answering `contains` to "is the approved commit in the branch?", and every git call kept. */
async function approvedWorld(contains: "yes" | "no" | "error" | "throws") {
  const { ctx, task } = await world()
  let heads = 0
  const git: Ctx["git"] = {
    ...ctx.git,
    run: async (cwd, args, options) => {
      if (args[0] === "merge-base") {
        if (contains === "throws") throw new Error("git is not here")
        return {
          code: contains === "yes" ? 0 : contains === "no" ? 1 : 128,
          stdout: "",
          stderr: contains === "error" ? "fatal: not a valid object name" : "",
        }
      }
      // HEAD is the approved commit at the first look and has moved on by the next one.
      if (args[0] === "rev-parse" && args.includes("HEAD"))
        return { code: 0, stdout: `${heads++ === 0 ? APPROVED : LATER}\n`, stderr: "" }
      return ctx.git.run(cwd, args, options)
    },
  }
  const pushes = () =>
    Bun.file(join(root, "pushed"))
      .text()
      .then((text) =>
        text
          .trim()
          .replace(/qualitylayer-[\da-f-]{36}/, "qualitylayer")
          .split("\n"),
      )
      .catch(() => [])
  return { ctx: { ...ctx, git }, task, pushes }
}

describe("the commit a task's pull request carries", () => {
  test("the approved commit is pushed by its id to the task's branch, whatever HEAD has become", async () => {
    const { ctx, task, pushes } = await approvedWorld("yes")
    const made = await createPullRequest(ctx, task, await shown(ctx))
    expect(made.ok && made.data.url).toBe(URL)
    expect(await pushes()).toEqual([
      `push --no-follow-tags --recurse-submodules=no qualitylayer ${APPROVED}:refs/heads/feature`,
    ])
    const [created] = await bodyCalls()
    expect(created?.args).toContain("--head feature")
  })

  for (const [contains, words] of [
    ["no", "amended or rebased"],
    ["error", "could not tell"],
    ["throws", "could not tell"],
  ] as const)
    test(`nothing is pushed when git answers "${contains}" for the approved commit: the opening fails with the reason`, async () => {
      const { ctx, task, pushes } = await approvedWorld(contains)
      const made = await createPullRequest(ctx, task, await shown(ctx))
      expect(made.ok).toBe(false)
      if (made.ok) throw new Error("opened")
      expect(made.error.message).toContain(words)
      expect(made.error.message).toContain(APPROVED.slice(0, 7))
      expect(made.error.message).toContain("Nothing was pushed")
      expect(await pushes()).toEqual([])
      expect(await bodyCalls()).toEqual([])
    })

  test("without the approved commit on record, or for another place than the approval named, nothing goes out", async () => {
    const { ctx, task, pushes } = await approvedWorld("yes")
    const { to } = await shown(ctx)
    for (const [approved, words] of [
      [{ head: undefined, to }, "not on record"],
      [{ head: APPROVED, to: "elsewhere" }, "is not the one your approval named"],
      [{ head: APPROVED, to: undefined }, "is not the one your approval named"],
    ] as const) {
      const made = await createPullRequest(ctx, task, approved)
      if (made.ok) throw new Error("opened")
      expect(made.error.message).toContain(words)
      expect(made.error.message).toContain("Create pull request…")
    }
    expect(await pushes()).toEqual([])
    expect(await bodyCalls()).toEqual([])
  })
})

describe("a task's pull request", () => {
  test("opens with the body as exported, in one call, with no pictures and no line for a share", async () => {
    const { ctx, task } = await world()

    const made = await createPullRequest(ctx, task, await shown(ctx))

    expect(made.ok && made.data.url).toBe(URL)
    const calls = await bodyCalls()
    expect(calls.map((c) => c.args.split(" ").slice(0, 3).join(" "))).toEqual(["pr create --title"])
    const [created] = calls
    expect(created?.body).toContain("## Why")
    // The reviewer passed this fixture's points; QualityLayer's own sections stay in its file.
    expect(created?.body).toContain(
      "## How it was proven\n\n3 of 3 proven\n\n- **The binary prints its version**\n",
    )
    expect(created?.body).not.toMatch(/## (?:Ship|Code|Checks)|<!--/)
    expect(created?.body).not.toMatch(/!\[|data:image/)
    expect(created?.body).not.toContain("Reviewed in QualityLayer")
    expect(created?.args).toContain("--body-file")
    // The file the create read is the records file.
    expect(created?.args).toContain(bodyFilePath(task))
    expect(await ctx.fs.readFile(bodyFilePath(task))).toBe(created?.body ?? "")
    // The address is remembered: the next look finds the pull request.
    expect((await createPullRequest(ctx, task, await shown(ctx))).ok).toBe(true)
    expect((await bodyCalls()).length).toBe(1)
  })
})
