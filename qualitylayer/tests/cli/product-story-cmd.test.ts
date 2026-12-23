import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { productCmd } from "../../src/cli/commands/product.ts"
import { realCtx } from "../../src/ctx.ts"
import { importMakekitFolder } from "../helpers/import-makekit.ts"

async function staysRepo(): Promise<{ repo: string; src: string }> {
  const src = await mkdtemp(join(tmpdir(), "ql-story-src-"))
  const repo = await mkdtemp(join(tmpdir(), "ql-story-repo-"))
  for (const dir of ["components", "flows", "screens"])
    await mkdir(join(src, dir), { recursive: true })
  await writeFile(
    join(src, "product.json"),
    JSON.stringify({ id: "prd_stays", name: "Stays", brief: "Short-stay marketplace." }),
  )
  await writeFile(join(src, "tokens.json"), JSON.stringify({ radius: 8 }))
  await writeFile(join(src, "fixtures.json"), JSON.stringify({}))
  for (const [id, name] of [
    ["scr_1", "Search results"],
    ["scr_2", "Listing detail"],
  ])
    await writeFile(
      join(src, `screens/${id}.json`),
      JSON.stringify({ id, name, root: { id: `n-${id}`, kind: "stack" } }),
    )
  await writeFile(
    join(src, "flows/flw_search.json"),
    JSON.stringify({
      id: "flw_search",
      name: "Search",
      type: "master",
      status: "confirmed",
      steps: [
        { id: "stp_1", screenId: "scr_1" },
        { id: "stp_2", screenId: "scr_2" },
      ],
    }),
  )
  const imported = await importMakekitFolder(repo, src, { artifactName: "stays-app" })
  if (!imported.ok) throw new Error(imported.error.message)
  expect(await Bun.spawn(["git", "init", "-q", repo]).exited).toBe(0)
  return { repo, src }
}

const message = (result: { ok: boolean; error?: { message: string } }) =>
  result.ok ? "ok" : (result.error?.message ?? "")

test("product story, research and ask commands", async () => {
  const { repo, src } = await staysRepo()
  const home = await mkdtemp(join(tmpdir(), "ql-story-home-"))
  try {
    const ctx = {
      ...realCtx({ cwd: repo, env: { PATH: process.env.PATH } }),
      home,
      makekitApp: async () => "/fixture/MakeKit.app",
    }
    const product = (...args: string[]) => productCmd(ctx, args)

    expect(message(await product("story", "show"))).toBe("Supply a Product story ID.")
    expect(message(await product("story", "show", "S999"))).toBe("Unknown Product story S999")
    expect(message(await product("story", "launch", "S2"))).toContain("product story <show|edit")
    expect(message(await product("story", "edit", "S2", "not json"))).toBe(
      "Supply the story patch as a JSON object or with --file.",
    )

    const shown = await product("story", "show", "S2")
    expect(shown.ok).toBe(true)
    if (!shown.ok) return
    expect(shown.data).toMatchObject({ story: { id: "S2" } })
    expect(shown.data).not.toHaveProperty("card")
    const route = (shown.data as { route: string }).route

    const added = await product("story", "add-to-board", "S2")
    expect(added.ok).toBe(true)
    if (!added.ok) return
    const card = (added.data as { card: string }).card
    expect(added.data).toMatchObject({
      storyRoute: route,
      route: expect.stringContaining(`/${encodeURIComponent(card)}`),
    })
    const again = await product("story", "add-to-board", "S2")
    expect(again.ok && (again.data as { card: string }).card).toBe(card)
    const linked = await product("story", "show", "S2")
    expect(linked.ok && linked.data).toMatchObject({
      card,
      boardRoute: expect.stringContaining(`/${encodeURIComponent(card)}`),
    })

    const link = { artifact: "stays-app", screenId: "scr_1", label: "Search results" }
    const design = (...args: string[]) => product("story", "design", "S2", ...args)
    const none = await design()
    expect(none.ok && none.data).toEqual({ story: "S2", design: null })
    expect(message(await design("--artifact", "stays-app"))).toContain("--screen <id>")
    expect(message(await design("--artifact", "stays-app", "--screen", "scr_9"))).toBe(
      "Choose a screen in the selected design.",
    )
    expect((await design("--artifact", "stays-app", "--screen", "scr_1")).ok).toBe(true)
    const found = await design()
    expect(found.ok && found.data).toEqual({ story: "S2", design: link })
    const removed = await design("--remove")
    expect(removed.ok && removed.data).toEqual({ story: "S2", design: null, removed: link })
    expect(message(await design("--remove"))).toBe("Story S2 has no linked design.")
    expect(message(await product("story", "design", "S999"))).toContain("moved or was removed")

    const goal = { goal: "Book faster", measure: "Under a minute" }
    const goals = await product("doc", "set", "goals", JSON.stringify([goal]))
    expect(goals.ok && goals.data).toMatchObject({ product: { goals: [goal] } })
    expect(message(await product("doc", "set", "goals", '[{"goal":"Alone"}]'))).toContain("JSON")
    const chosen = await product("doc", "set", "design", "stays-app")
    expect(chosen.ok && chosen.data).toMatchObject({
      product: { defaultDesignArtifact: "stays-app" },
    })
    expect((await product("doc", "set", "design", "missing")).ok).toBe(false)

    const without = { ...ctx, makekitApp: async () => null }
    expect(message(await productCmd(without, ["story", "design", "S2"]))).toContain(
      "unknown command",
    )

    const research = await product("research", "list")
    expect(research.ok).toBe(true)
    expect(message(await product("research", "show", "nope"))).toBe("Unknown research record nope")

    expect(message(await product("ask", "nowhere", "hi"))).toContain("Choose one of prd")
    expect(message(await product("ask", "prd"))).toBe("Supply the request to send to Chat.")
    for (const tab of ["prd", "research", "personas", "design", "brief"])
      expect(message(await product("ask", tab, "--id", "missing", "hi"))).toBe(
        "The selected Product record is unavailable.",
      )
  } finally {
    for (const dir of [repo, src, home]) await rm(dir, { recursive: true, force: true })
  }
})
