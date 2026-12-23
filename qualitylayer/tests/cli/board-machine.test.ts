import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { boardCmd } from "../../src/cli/commands/board.ts"
import { matchingCards } from "../../src/core/board/search.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import { realCtx } from "../../src/ctx.ts"
import { addMachine } from "../../src/server/machines/store.ts"

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function makeCliRepo() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ql-board-cli-")))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const home = join(root, ".qualitylayer")
  const repoDir = join(root, "repo")
  await mkdir(home, { recursive: true })
  await mkdir(repoDir, { recursive: true })
  const run = async (...args: string[]) => {
    const p = Bun.spawn(["git", ...args], { cwd: repoDir, stdout: "pipe", stderr: "pipe" })
    if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text())
  }
  await run("init", "-b", "main")
  await run("config", "user.email", "test@example.com")
  await run("config", "user.name", "Test")
  await writeFile(join(repoDir, "README.md"), "hi\n")
  await run("add", "README.md")
  await run("commit", "-m", "init")
  return realCtx({
    cwd: repoDir,
    env: { HOME: root, QUALITYLAYER_HOME: home, PATH: process.env.PATH ?? "" },
  })
}

test("CLI board create, assign, show, and list support --machine, --branch, and --allow-origin-behind", async () => {
  const ctx = await makeCliRepo()
  for (const name of ["gpu-box", "mac-studio"])
    expect(typeof (await addMachine(ctx, { name, target: `me@${name}` }))).toBe("object")

  // Local card (no --machine)
  const c1 = await boardCmd(ctx, ["create", "--title", "Local task", "--agent", "claude-code"])
  expect(c1.ok).toBe(true)

  // Remote card with --machine, --branch, --allow-origin-behind
  const c2 = await boardCmd(ctx, [
    "create",
    "--title",
    "GPU benchmark",
    "--agent",
    "codex",
    "--machine",
    "gpu-box",
    "--branch",
    "dev",
    "--allow-origin-behind",
  ])
  expect(c2.ok).toBe(true)

  // Show returns machine, branch, allowOriginBehind
  const shown = (await boardCmd(ctx, ["show", "B-2"])) as { ok: true; data: { card: BoardCard } }
  expect(shown.ok).toBe(true)
  expect(shown.data.card.machine).toBe("gpu-box")
  expect(shown.data.card.branch).toBe("dev")
  expect(shown.data.card.allowOriginBehind).toBe(true)

  // List filtered by --machine gpu-box
  const gpuList = (await boardCmd(ctx, ["list", "--machine", "gpu-box"])) as {
    ok: true
    data: BoardState
  }
  expect(gpuList.ok).toBe(true)
  expect(gpuList.data.cards.map((c) => c.id)).toEqual(["B-2"])

  // List filtered by --machine this
  const localList = (await boardCmd(ctx, ["list", "--machine", "this"])) as {
    ok: true
    data: BoardState
  }
  expect(localList.ok).toBe(true)
  expect(localList.data.cards.map((c) => c.id)).toEqual(["B-1"])

  // Assign --machine this moves B-2 back to local
  const reassigned = await boardCmd(ctx, ["assign", "B-2", "--machine", "this"])
  expect(reassigned.ok).toBe(true)
  const shownAfter = (await boardCmd(ctx, ["show", "B-2"])) as {
    ok: true
    data: { card: BoardCard }
  }
  expect(shownAfter.data.card.machine).toBeUndefined()

  // Assign --machine mac-studio sets target machine without needing --agent
  const toStudio = await boardCmd(ctx, ["assign", "B-1", "--machine", "mac-studio"])
  expect(toStudio.ok).toBe(true)
  const shownB1 = (await boardCmd(ctx, ["show", "B-1"])) as { ok: true; data: { card: BoardCard } }
  expect(shownB1.data.card.machine).toBe("mac-studio")

  // matchingCards supports machine:local and machine:<id> filters
  const full = (await boardCmd(ctx, ["list"])) as { ok: true; data: BoardState }
  expect(matchingCards(full.data, "", "machine:mac-studio").map((c) => c.id)).toEqual(["B-1"])
  expect(matchingCards(full.data, "", "machine:local").map((c) => c.id)).toEqual(["B-2"])
  expect(matchingCards(full.data, "mac-studio", "all").map((c) => c.id)).toEqual(["B-1"])
})

test("a machine that is not paired is refused; a paired one is named by its name or address", async () => {
  const ctx = await makeCliRepo()
  await boardCmd(ctx, ["create", "--title", "Idea"])
  const refused = await boardCmd(ctx, ["assign", "B-1", "--machine", "foo"])
  expect(!refused.ok && refused.error.message).toContain("No machine is called foo")
  const added = await addMachine(ctx, { name: "GPU Box", target: "me@gpu-box" })
  if (typeof added === "string") throw new Error(added)
  for (const named of ["GPU Box", "me@gpu-box", added.id])
    expect(await boardCmd(ctx, ["assign", "B-1", "--machine", named])).toMatchObject({
      data: { cards: [{ machine: added.id }] },
    })
})

test("--factory and --param choose, change and take back a card's factory", async () => {
  const ctx = await makeCliRepo()
  const card = async (...args: string[]) => {
    const done = await boardCmd(ctx, args)
    if (!done.ok) throw new Error(done.error.message)
    return (done.data as BoardState).cards[0]?.factory
  }
  const hotfix = { id: "ql/hotfix" }
  expect(await card("create", "--title", "Idea", "--factory", "ql/hotfix")).toEqual(hotfix)
  expect(await card("assign", "B-1", "--param", "securityScans=always")).toMatchObject({
    ...hotfix,
    parameters: { securityScans: "always" },
  })
  for (const wrong of [
    ["edit", "B-1", "--factory", "nope"],
    ["edit", "B-1", "--factory", "ql/watcher"],
    ["edit", "B-1", "--param", "nope=1"],
    ["edit", "B-1", "--param"],
    ["link", "B-1", "--kind", "note", "--text", "x", "--factory", "ql/hotfix"],
    ["edit", "B-1", "--folder", "/tmp"],
    ["assign", "B-1", "--folder", "/tmp"],
  ])
    expect((await boardCmd(ctx, wrong)).ok, wrong.join(" ")).toBe(false)
  expect(await card("edit", "B-1", "--factory", "default")).toBeUndefined()
  expect(await card("start", "B-1", "--factory", "ql/bugfix")).toEqual({ id: "ql/bugfix" })
})

test("targets and a remote folder need the running server and say how to start it", async () => {
  const base = await makeCliRepo()
  const ctx = {
    ...base,
    env: {
      ...base.env,
      get: (name: string) => (name === "QUALITYLAYER_NO_COCKPIT" ? "1" : base.env.get(name)),
    },
  }
  const refused = await boardCmd(ctx, ["targets"])
  expect(!refused.ok && refused.error.message).toContain("qualitylayer app ensure")
})
