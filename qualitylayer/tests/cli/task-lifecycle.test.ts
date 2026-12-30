// `task delete`, `task rename` and `task jira-sync`: the App's own functions, and the person's words
// for what cannot be undone or leaves this computer.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { settingsCmd } from "../../src/cli/commands/settings.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { readConfig } from "../../src/core/config.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { recordApproval } from "../../src/core/ship/landing.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { knownChecks } from "../../src/core/task/known-checks.ts"
import { patchReadme, type Task } from "../../src/core/task/store.ts"
import type { Ctx, Result } from "../../src/ctx.ts"
import { agentChat } from "../helpers/agentChat.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"
import { atTerminal } from "../helpers/processesAbove.ts"

let w: World
let repo: Repo
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("lifecycle")
})
afterAll(() => w.cleanup())

const chat = (...said: string[]) => agentChat(w.root, repo.dir, said)
const message = async (ctx: Ctx, args: string[]) => {
  const result = await taskCmd(ctx, args)
  return result.ok ? "" : result.error.message
}

async function archived(words: string): Promise<Task> {
  const task = await repo.task(words)
  expect((await atTerminal(() => taskCmd(repo.ctx, ["archive", task.slug]))).ok).toBe(true)
  return task
}

test("delete needs the task's name twice, the person's own words and an archived task", async () => {
  const task = await archived("Delete me for good")
  const asked = ["--asked", "Delete the task “Delete me for good”"]
  const all = ["delete", task.slug, "--confirm", task.slug]
  const ctx = await chat("Delete the task “Delete me for good”. I do not need it.", "ok")

  expect(await message(ctx, ["delete", task.slug, ...asked])).toContain("--confirm")
  expect(await message(ctx, ["delete", task.slug, "--confirm", "another", ...asked])).toContain(
    "--confirm",
  )
  expect(await message(ctx, [...all, "--force", ...asked])).toContain("usage")
  expect(await message(ctx, all)).toContain("Only the person deletes a task")
  // Words the agent made up around a short message of the person's are not theirs.
  expect(await message(ctx, [...all, "--asked", "ok, delete everything"])).toContain(
    "not whole sentences the person typed",
  )
  expect(existsSync(task.dir)).toBe(true)

  const open = await repo.task("Still open")
  const deleteOpen = ["delete", open.slug, "--confirm", open.slug]
  expect(await message(ctx, [...deleteOpen, ...asked])).toContain("Still open")
  const about = await chat("Delete the task Still open.")
  expect(await message(about, [...deleteOpen, "--asked", "Delete the task Still open."])).toContain(
    "only an archived task",
  )
  // The person's words for one task do not delete another.
  const search = await archived("Search page")
  const other = await chat("Delete the Search page task for good.")
  expect(
    await message(other, [...all, "--asked", "Delete the Search page task for good."]),
  ).toContain("Delete me for good")
  expect(existsSync(search.dir)).toBe(true)
  await chat("Delete the task “Delete me for good”. I do not need it.", "ok")

  const deleted = await taskCmd(ctx, [...all, ...asked])
  expect(deleted).toMatchObject({ ok: true, data: { task: task.slug, deleted: true } })
  expect(existsSync(task.dir)).toBe(false)
  expect(existsSync(task.runtimeDir)).toBe(false)
})

test("an agent whose own record cannot be read deletes nothing", async () => {
  const task = await archived("Nobody can prove it")
  const ctx = await agentChat(join(w.root, "elsewhere"), repo.dir, [], {
    QUALITYLAYER_HOME: w.home,
  })
  const said = await message(ctx, [
    "delete",
    task.slug,
    "--confirm",
    task.slug,
    "--asked",
    "delete it",
  ])
  expect(said).toContain("could not confirm")
  expect(existsSync(task.dir)).toBe(true)
})

test("archive takes a whole sentence of the person's and refuses words made up around it", async () => {
  const task = await repo.task("Archive by words")
  const ctx = await chat("Nice. Now archive the task Archive by words.", "ok")
  expect(await message(ctx, ["archive", task.slug, "--asked", "ok, archive them all"])).not.toBe("")
  expect(
    (await taskCmd(ctx, ["archive", task.slug, "--asked", "Now archive the task Archive by words"]))
      .ok,
  ).toBe(true)
})

test("a chat about one task needs no name for it, and always one for another", async () => {
  const own = await repo.task("Invoices")
  const other = await repo.task("Receipts")
  const ctx = await chat("Yes, archive it.", "Archive Receipts instead.")
  await bindSession(ctx, own)
  const archive = (task: Task, words: string) =>
    message(ctx, ["archive", task.slug, "--asked", words])
  expect(await archive(other, "Yes, archive it.")).toContain("Receipts or ")
  expect(await archive(own, "Archive Receipts instead.")).toContain("Invoices or ")
  expect(await archive(own, "Yes, archive it.")).toBe("")
  expect(await archive(other, "Archive Receipts instead.")).toBe("")

  // Of a round an agent repeats, nobody types the date: its name does while only one stands.
  const words = "Please clean up this PR round that is still in the App."
  const rounds = [
    await repo.task("PR round 29 Dec 09:05"),
    await repo.task("PR round 29 Dec 09:26"),
  ]
  const elsewhere = await chat(words)
  await bindSession(elsewhere, own)
  const clean = (task: Task) => message(elsewhere, ["archive", task.slug, "--asked", words])
  expect(await clean(rounds[0] as Task)).toContain("PR round 29 Dec 09:05 or ")
  await atTerminal(() => taskCmd(repo.ctx, ["archive", (rounds[1] as Task).slug]))
  expect(await clean(rounds[0] as Task)).toBe("")
})

test("after the approval the chat still decides its own task: a later edit, then the pull request", async () => {
  const shop = await w.repo("shop")
  const bare = join(w.root, "shop.git")
  await shop.git("clone", "-q", "--bare", shop.dir, bare)
  await shop.git("remote", "add", "origin", bare)
  const task = await shop.task("Add a mean")
  await shop.write({
    "mean.py": "first\n",
    [`docs/plans/${task.slug}/agents/02-implement.md`]:
      "# Build\n\n## Task cards\n\n### Slice 1: one\n\n- [x] T1 one\n\n#### T1\n- **Objective:** one\n- **Files:** `mean.py`\n",
  })
  await patchReadme(shop.ctx, task, { stage: "shipped" })
  await recordApproval(shop.ctx, { ...task, stage: "shipped" }, "main")
  const still = await shop.task("Another one that is still open")
  const says = async (...words: string[]) => {
    // Only the system's own tools: the developer's `gh` or `bkt` would be asked about these addresses.
    const env: Record<string, string> =
      process.platform === "win32" ? {} : { PATH: "/usr/bin:/bin" }
    const ctx = await agentChat(w.root, shop.dir, words, env)
    await bindSession(ctx, task)
    return ctx
  }
  const why = async (reply: Promise<Result<unknown>>) => {
    const result = await reply
    return result.ok ? "" : result.error.message
  }
  const before = await says("Sieht gut aus.")
  await Bun.sleep(5)
  await shop.write({ "mean.py": "second\n" })
  const approve = (ctx: Ctx, words: string) => gateCmd(ctx, ["decide", "approve", "--asked", words])
  const create = (ctx: Ctx, words: string) => shipCmd(ctx, ["create", "--asked", words])
  expect(await why(approve(before, "Sieht gut aus."))).toContain("ask them once")
  const ctx = await says("Passt auch so, mach einen PR dafür auf.")
  expect(await why(create(ctx, "mach einen PR auf"))).toContain("not in a message")
  const both = "Passt auch so, mach einen PR dafür auf"
  expect(await why(create(ctx, "mach einen PR dafür auf"))).toContain(both)
  expect(await why(create(ctx, both))).toContain("gate decide approve --asked")
  expect(await why(approve(ctx, both))).toBe("")
  expect(await create(ctx, both)).toMatchObject({
    ok: true,
    data: { task: task.slug, done: ["commit", "push"], title: "Add a mean" },
  })
  const pushed = (await shop.git("--git-dir", bare, "branch", "--list", "ql/*")).trim()
  expect(await shop.git("--git-dir", bare, "show", `${pushed}:mean.py`)).toBe("second\n")
  expect(await shop.git("--git-dir", bare, "rev-list", "--count", "main")).toBe("1\n")

  // The same repository behind an invented Bitbucket, whose ssh is a shell script (none on Windows).
  if (process.platform === "win32") return
  const ssh = join(w.root, "bin", "ssh")
  await mkdir(join(w.root, "bin"), { recursive: true })
  await writeFile(
    ssh,
    `#!/bin/sh\ncase "$*" in *BatchMode=yes*upload-pack*) exec git-upload-pack "${bare}";; esac\nexit 1\n`,
  )
  await chmod(ssh, 0o755)
  await shop.git("config", "core.sshCommand", ssh)
  await shop.git("remote", "set-url", "origin", "git@bitbucket.acme.example:shop/web.git")
  const status = async () => {
    const result = await shipCmd(ctx, ["status"])
    return result.ok ? (result.terminalText ?? "") : result.error.message
  }
  // Nobody pushed there from here, and yet the branch is there.
  expect(await status()).toContain(`${pushed} is at the approved commit on bitbucket.acme.example`)
  expect(await status()).toMatch(/opens no requests on bitbucket\.acme\.example.*`bkt`.*--opened/)
  const requests = "projects/SHOP/repos/web/pull-requests"
  const open = (address: string) => shipCmd(ctx, ["create", "--opened", address, "--asked", both])
  for (const address of [
    `http://bitbucket.acme.example/${requests}/7`,
    `https://bitbucket.acme.example.evil.example/${requests}/7`,
    `https://me:secret@bitbucket.acme.example/${requests}/7`,
    "https://bitbucket.acme.example/projects/SHOP/repos/other/pull-requests/7",
    `javascript:alert(1)//bitbucket.acme.example/${requests}/7`,
  ])
    expect(await why(open(address)), address).toContain("Nothing was kept")
  const url = `https://bitbucket.acme.example/${requests}/7`
  expect(await open(`${url}/overview?from=mail#top`)).toMatchObject({ data: { url, number: 7 } })
  const kept = await status()
  expect(kept).toContain(`The pull request is at ${url}. This pull request is not followed here`)
  expect(kept).not.toMatch(/is open|passed|Merged|approved commit/)
  // Kept while its branch lacked the approved commit: the way there stays open.
  await shop.git("update-ref", `refs/remotes/origin/${pushed}`, "main")
  const record = join(task.runtimeDir, "pull-request.json")
  await writeFile(record, JSON.stringify({ ...(await Bun.file(record).json()), head: "" }))
  expect(await status()).toContain("approved commit")

  // From the Plan's approval on an address is kept too, for words said any time before; it approves nothing.
  const early = await says("Yes, open it for Another one that is still open.", "And go on.")
  await bindSession(early, still)
  const name = () =>
    shipCmd(early, [
      ...["create", "--opened", `https://bitbucket.acme.example/${requests}/8`],
      ...["--asked", "Yes, open it for Another one that is still open."],
    ])
  await patchReadme(shop.ctx, still, { stage: "plan" })
  expect(await why(name())).toContain("once its Plan is approved")
  await patchReadme(shop.ctx, still, { stage: "implement" })
  expect(await name()).toMatchObject({ data: { number: 8 } })
  expect(await why(shipCmd(early, ["create", "--asked", "And go on."]))).toContain("already")
})

test("a new Plan takes the checks of the last shipped task, without one that names files gone since", async () => {
  const task = await repo.task("Old checks")
  await patchReadme(repo.ctx, task, { stage: "shipped" })
  const file = join(task.dir, "01-plan.md")
  const checks = "`cd shop && bun run lint` · `cd shop && bun run test tests/old/gone.test.ts`"
  await writeFile(file, `${await readFile(file, "utf8")}\n**Project checks:** ${checks}\n`)
  const found = await resolveRepo(repo.ctx)
  if (!found.ok) throw new Error("no repository")
  expect(await knownChecks(repo.ctx, found.data)).toEqual(["cd shop && bun run lint"])
  await mkdir(join(task.repoRoot, "shop/tests/old"), { recursive: true })
  await writeFile(join(task.repoRoot, "shop/tests/old/gone.test.ts"), "")
  expect(await knownChecks(repo.ctx, found.data)).toHaveLength(2)
})

test("rename works at every step and changes the title alone", async () => {
  const task = await repo.task("First name")
  await patchReadme(repo.ctx, task, { stage: "shipped" })
  const ctx = await chat("anything")
  expect(await message(ctx, ["rename", task.slug])).toContain("usage")
  expect(await message(ctx, ["rename", "no-such-task", "Better"])).toContain("No task named")
  const renamed = await taskCmd(ctx, ["rename", task.slug, "Better name"])
  expect(renamed).toMatchObject({ ok: true, data: { task: task.slug, title: "Better name" } })
  const text = await readFile(join(task.dir, "01-plan.md"), "utf8")
  expect(text).toContain("title: Better name")
  expect(text).toContain("stage: shipped")
})

test("jira-sync hands the summary back, or posts it with the person's own command line", async () => {
  const task = await repo.task("Paging")
  const ctx = await chat("Update the Jira ticket of Paging please")
  const asked = ["--asked", "Update the Jira ticket of Paging please"]
  expect(await message(ctx, ["jira-sync", task.slug])).toContain("Only the person decides")
  expect(await message(ctx, ["jira-sync", task.slug, ...asked])).toContain("valid Jira issue URL")
  await patchReadme(repo.ctx, task, { from: "https://acme.atlassian.net/browse/SHOP-12" })
  const handed = await taskCmd(ctx, ["jira-sync", task.slug, ...asked])
  expect(handed).toMatchObject({
    ok: true,
    data: { issue: "SHOP-12", posted: false, markdown: expect.stringContaining("Paging") },
  })

  // The stand-in for the person's own command line is a shell script, which Windows cannot start.
  if (process.platform === "win32") return
  const bin = join(w.root, "jira-bin")
  const log = join(w.root, "acli.log")
  await mkdir(bin)
  await writeFile(join(bin, "acli"), `#!/bin/sh\necho "$*" >> "${log}"\necho '{"ok":true}'\n`)
  await chmod(join(bin, "acli"), 0o755)
  await writeFile(
    join(w.home, "projects", task.repoId, "jira.local.json"),
    JSON.stringify({ baseUrl: "https://acme.atlassian.net", authMode: "cli", cliProgram: "acli" }),
  )
  const posting = await agentChat(w.root, repo.dir, ["Update the Jira ticket of Paging please"], {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
  })
  const posted = await taskCmd(posting, ["jira-sync", task.slug, ...asked])
  expect(posted).toMatchObject({ ok: true, data: { posted: true } })
  expect(await readFile(log, "utf8")).toContain("SHOP-12")
})

test("words that take the approvals off one task count for that task alone, and any other sentence as before", async () => {
  const invoice = await repo.task("Invoice export")
  const search = await repo.task("Search index")
  const one = "Schalte die Freigaben für Invoice export ab."
  const all = "Keine Freigaben mehr, bitte."
  // A title of one everyday word is no name in a sentence, and an abandoned task's still is one.
  await repo.task("Freigaben")
  const letters = await repo.task("Refund letters")
  await patchReadme(await chat(), letters, { stage: "abandoned" }, "test")
  const past = "No approvals for Refund letters any more."
  const ctx = await chat(one, all, past)
  const off = (task: Task, words: string) =>
    message(ctx, ["set", "--task", task.slug, "gates=none", "--asked", words])
  const setting = async (words: string) => {
    const set = await settingsCmd(ctx, ["set", "gateMode", "autonomous", "--asked", words])
    return set.ok ? "" : set.error.message
  }
  expect(await off(search, one)).toContain("“Invoice export”, so it counts for that task alone")
  expect(await setting(one)).toContain("“Invoice export”, so it counts for that task alone")
  expect((await readConfig(ctx)).gateMode).toBe("two-gates")
  expect(await setting(past)).toContain("“Refund letters”, so it counts for that task alone")
  expect(await off(invoice, one)).toBe("")
  expect(await off(search, all)).toBe("")
  expect(await setting(all)).toBe("")
})
