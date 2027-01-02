// What the person was shown stays: one version each, whatever else is written, renamed or joined.
import { afterAll, expect, test } from "bun:test"
import { join } from "node:path"
import { newCmd } from "../../src/cli/commands/artifact-new.ts"
import type { Where } from "../../src/cli/commands/artifact-shared.ts"
import { showCmd } from "../../src/cli/commands/artifact-show.ts"
import { workspaceCmd } from "../../src/cli/commands/artifact-workspace.ts"
import { listArtifacts } from "../../src/core/artifact/store.ts"
import { changeWords, pairSections } from "../../src/core/artifact/version-changes.ts"
import { artifactVersions, findVersion } from "../../src/core/artifact/versions.ts"
import { versionsDir } from "../../src/core/artifact/versions-store.ts"
import { readArtifactSource } from "../../src/core/artifact/workspace.ts"
import {
  keepChangedRevisions,
  rememberRevision,
} from "../../src/core/artifact/workspace-history.ts"
import { page } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

async function place() {
  const { ctx, repo } = await world()
  const at: Where = { repo, task: null }
  const home = { scope: "project" as const, root: repo.root, repoId: repo.id }
  const file = (name: string) => `docs/artifacts/${name}.html`
  const project = { project: true } as const
  const write = (name: string, title: string) =>
    Bun.write(join(repo.root, file(name)), page(title, title))
  return {
    ...{ ctx, home, file, write },
    create: (name: string, flags = {}) => newCmd(ctx, at, name, { ...project, ...flags }),
    show: async (name: string, title?: string, changed?: string) => {
      if (title) await write(name, title)
      return unwrap(await showCmd(ctx, at, name, { ...project, ...(changed ? { changed } : {}) }))
    },
    command: async (sub: string, name: string, flags = {}, rest: string[] = []) =>
      unwrap(
        await workspaceCmd(ctx, at, { sub, name, rest, flags: { ...project, ...flags } }),
      ) as Record<string, unknown>,
    /** `v1 First: its note`, the oldest first. */
    versions: async (name: string) =>
      (await artifactVersions(ctx, home, file(name)))
        .reverse()
        .map(({ version, title, note }) => `v${version} ${title}${note ? `: ${note}` : ""}`),
    text: async (name: string) => unwrap(await readArtifactSource(ctx, home, file(name))).html,
  }
}

test("each round that was shown is one version, and nothing pushes it out", async () => {
  const at = await place()
  const { ctx, home, file } = at
  unwrap(await at.create("plan"))
  await at.show("plan")
  expect(await at.versions("plan")).toEqual([])
  await at.show("plan", "First", "Two ways to pay")
  // Shown again as it is, and saved in between without being shown: still one.
  await at.show("plan")
  await at.write("plan", "Between")
  await keepChangedRevisions(ctx, home, [file("plan")], true)
  await at.show("plan", "Second")
  const both = ["v1 First: Two ways to pay", "v2 Second"]
  expect(await at.versions("plan")).toEqual(both)
  // Another artifact is busier than the shared store for Undo holds.
  for (let n = 0; n < 65; n++)
    await rememberRevision({ ctx, home, file: file("other"), html: `${n}`, action: "saved" })
  const { revision } = unwrap(await readArtifactSource(ctx, home, file("plan")))
  await at.command("rename", "plan", { to: "checkout", "if-match": revision })
  expect(await at.versions("checkout")).toEqual(both)
  // Deleted, its name is free: another artifact begins at 1, and the deleted one comes back whole.
  await at.command("delete", "checkout")
  await at.show("checkout", "Another")
  expect(await at.versions("checkout")).toEqual(["v1 Another"])
  await at.command("rename", "checkout", {
    to: "another",
    "if-match": unwrap(await readArtifactSource(ctx, home, file("checkout"))).revision,
  })
  await at.command("restore", "checkout")
  expect(await at.versions("checkout")).toEqual(both)
  expect((await findVersion(ctx, home, file("checkout"), "v1"))?.html).toContain("First")
})

test("using an old version adds one, and its undo takes that back", async () => {
  const at = await place()
  await at.show("plan", "First")
  await at.show("plan", "Second")
  await at.command("restore", "plan", { revision: "v1" })
  expect(await at.versions("plan")).toEqual(["v1 First", "v2 Second", "v3 Second: Version 1 again"])
  await at.command("restore", "plan", { undo: true })
  expect(await at.versions("plan")).toEqual(["v1 First", "v2 Second"])
  expect(await at.text("plan")).toContain("Second")
})

test("a round under a new name joins the one it follows, and can be parted again", async () => {
  const at = await place()
  const { ctx, home, file } = at
  await at.show("one", "First")
  await at.show("one", "First, better")
  unwrap(await at.create("two", { after: "one" }))
  expect(await Bun.file(join(home.root, file("one"))).exists()).toBe(true)
  const shown = await at.show("two", "Second")
  expect(shown).toMatchObject({ version: 3, earlier: [file("one")] })
  await at.show("two", "Third")
  const all = ["v1 First", "v2 First, better", "v3 Second", "v4 Third"]
  expect(await at.versions("two")).toEqual(all)
  const listed = await listArtifacts(ctx, home, { comments: [] })
  expect(listed.map(({ file: name, version, was }) => ({ name, version, was }))).toEqual([
    { name: file("two"), version: 4, was: [file("one")] },
  ])
  await at.command("join", "two", { undo: true })
  expect(await at.versions("one")).toEqual(["v1 First", "v2 First, better"])
  expect(await at.versions("two")).toEqual(["v1 Second", "v2 Third"])
  expect(await at.text("one")).toContain("First, better")
  await at.command("join", "two", {}, ["one"])
  expect(await at.versions("two")).toEqual(all)
})

// Until version 18: what 16.3 and earlier kept.
test("what an earlier release kept becomes versions, without its blank template", async () => {
  const at = await place()
  const { ctx, home, file } = at
  const keep = async (title: string, action: string, body = "") => {
    const html = page(title, title) + body
    await rememberRevision({ ctx, home, file: file("plan"), html, action })
    // A revision is named by its time.
    await Bun.sleep(2)
  }
  const blank =
    "<!-- draw it here, in the project's own design system --> One sentence on what this part shows."
  await keep("Plan", "shown", blank)
  await keep("First", "shown")
  await keep("First, a", "saved")
  await keep("First, b", "saved")
  await keep("Second", "shown")
  expect(await at.versions("plan")).toEqual(["v1 First", "v2 First, b", "v3 Second"])
  expect(versionsDir(ctx, home, file("plan"))).toContain("docs~artifacts~plan.html")
})

test("two versions differ by section: changed, new and gone, also in a page without named parts", () => {
  const part = (id: string, label: string, text: string) =>
    `<section id="${id}" data-screen-label="${label}"><h2>${label}</h2><div><section>${text}</section></div></section>`
  const words = (from: string, to: string) =>
    pairSections(from, to)
      .filter(({ changed }) => changed)
      .map((pair) => changeWords(pair, 2))
  const top = "<html><head><title>x</title></head><body><h1>Pay</h1>"
  const before = [
    part("a", "1 About", "same"),
    part("b", "2 Retry", "twice"),
    part("c", "3 Cost", "5"),
  ]
  const after = [
    part("a", "1 About", "same"),
    part("x", "2 Outbox", "once"),
    part("n", "3 Risk", "low"),
  ]
  expect(words(top + before.join(""), top + after.join(""))).toEqual([
    "Retry → Outbox",
    "Cost → Risk",
  ])
  expect(words(top + before.join(""), top + before.slice(0, 2).join(""))).toEqual([
    "Cost, gone in version 2",
  ])
  expect(words(top + before.slice(0, 2).join(""), top + before.join(""))).toEqual([
    "Cost, new in version 2",
  ])
  const plain = (title: string, why: string) =>
    `<!doctype html><title>${title}</title><meta name="ql:changed" content="${title}"><h1>Pay</h1>a<h2>Why</h2>${why}`
  expect(words(plain("Round 1", "b"), plain("Round 2", "c"))).toEqual(["Why"])
  expect(words(`${top}<script>1</script>`, `${top}<script>2</script>`)).toEqual([])
})
