import { expect, test } from "bun:test"
import { readFile, symlink, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { ARTIFACT_ADOPTIONS_MAX } from "../../src/core/home-caps.ts"
import { projectRuntimeDir } from "../../src/core/paths.ts"
import { resolveTask } from "../../src/core/task/store.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"

async function fixture() {
  const w = await world({ offline: true })
  const repo = await w.repo("standalone-adoption")
  const html = page(
    "Website",
    '<div id="root">Original</div>',
    '<meta name="ql:source-digest" content="fixture"><script src="website.js"></script>',
  )
  await repo.write({
    ".qualitylayer/artifacts/website/artifact.json": config({
      title: "Website",
      source: "prototype",
      entry: "index.html",
    }),
    "prototype/index.html": html,
    "prototype/website.js": "window.example = true;",
  })
  expect(
    (
      await artifactCmd(repo.ctx, [
        "new",
        "hero-refresh",
        "--on",
        "website",
        "--purpose",
        "A refreshed hero",
      ])
    ).ok,
  ).toBe(true)
  const dir = join(repo.dir, "docs/artifacts/hero-refresh")
  const guards = async () => {
    const draft = await artifactCmd(repo.ctx, ["inspect", "hero-refresh", "--project"])
    const target = await artifactCmd(repo.ctx, ["library", "inspect", "website"])
    if (!draft.ok || !target.ok) throw new Error("fixture source cannot be inspected")
    return {
      source: (draft.data as { adoption_revision: string }).adoption_revision,
      target: (target.data as { revision: string }).revision,
    }
  }
  const adopt = (seen: { source: string; target: string }) =>
    artifactCmd(repo.ctx, [
      "adopt",
      "hero-refresh",
      "--into",
      "website",
      "--if-match",
      seen.source,
      "--target-revision",
      seen.target,
      "--project",
    ])
  return {
    w,
    repo,
    dir,
    html,
    guards,
    adopt,
    history: join(projectRuntimeDir(repo.ctx, repo.ref.id), "artifact-adoptions.json"),
  }
}

test("standalone adoption binds both complete revisions and remains linked without copying or creating a task", async () => {
  const f = await fixture()
  try {
    const first = await f.guards()
    await writeFile(join(f.dir, "ql-draft.css"), "#root { color: red; }\n")
    const changed = await f.adopt(first)
    expect(changed.ok).toBe(false)
    expect(!changed.ok && changed.error.message).toContain("draft changed")
    const refreshed = await f.guards()
    await writeFile(join(f.repo.dir, "prototype/website.js"), "window.example = 'implemented';")
    expect((await f.adopt(refreshed)).ok).toBe(false)
    const seen = await f.guards()
    const adopted = await f.adopt(seen)
    expect(adopted.ok, JSON.stringify(adopted)).toBe(true)
    expect(await f.adopt(seen)).toEqual(adopted)
    expect(JSON.parse(await readFile(f.history, "utf8"))).toHaveLength(1)
    expect(await readFile(join(f.repo.dir, "prototype/index.html"), "utf8")).toBe(f.html)
    expect(await readFile(join(f.repo.dir, "prototype/website.js"), "utf8")).toBe(
      "window.example = 'implemented';",
    )
    const inspected = await artifactCmd(f.repo.ctx, ["inspect", "hero-refresh", "--project"])
    expect(inspected).toMatchObject({
      ok: true,
      data: {
        adoption: {
          draftCurrent: true,
          targetCurrent: true,
          draftRevision: seen.source,
          artifactRevision: seen.target,
        },
      },
    })
    await writeFile(join(f.dir, "ql-draft.css"), "#root { color: blue; }\n")
    expect(await artifactCmd(f.repo.ctx, ["inspect", "hero-refresh", "--project"])).toMatchObject({
      ok: true,
      data: { adoption: { draftCurrent: false, targetCurrent: true } },
    })
    const listed = await artifactCmd(f.repo.ctx, ["list", "--lasting", "--compact"])
    expect(listed).toMatchObject({ ok: true, data: { artifacts: [{ name: "website" }] } })
    expect(await resolveTask(f.repo.ctx, f.repo.ref)).toBeNull()
  } finally {
    await f.w.cleanup()
  }
})

test("corrupt, linked and full histories are kept intact, and workflow drafts retain their Review boundary", async () => {
  const f = await fixture()
  try {
    const seen = await f.guards()
    expect((await f.adopt(seen)).ok).toBe(true)
    const receipt = JSON.parse(await readFile(f.history, "utf8"))[0]
    await writeFile(
      f.history,
      JSON.stringify(Array.from({ length: ARTIFACT_ADOPTIONS_MAX }, () => receipt)),
    )
    await writeFile(join(f.dir, "ql-draft.css"), "#root { color: green; }\n")
    const next = await f.guards()
    const full = await f.adopt(next)
    expect(full.ok).toBe(false)
    expect(!full.ok && full.error.message).toContain("history is full")
    await writeFile(f.history, "malformed preserved history")
    expect((await f.adopt(next)).ok).toBe(false)
    expect(await readFile(f.history, "utf8")).toBe("malformed preserved history")
    expect(await artifactCmd(f.repo.ctx, ["inspect", "hero-refresh", "--project"])).toMatchObject({
      ok: true,
      data: { adoption_error: expect.any(String) },
    })
    await unlink(f.history)
    const outside = join(f.w.root, "outside.json")
    await writeFile(outside, "keep outside")
    await symlink(outside, f.history)
    expect((await f.adopt(next)).ok).toBe(false)
    expect(await readFile(outside, "utf8")).toBe("keep outside")
    const task = await f.repo.task("an active workflow")
    const scoped = {
      ...f.repo.ctx,
      env: {
        ...f.repo.ctx.env,
        get: (name: string) =>
          name === "QUALITYLAYER_TASK" ? task.slug : f.repo.ctx.env.get(name),
      },
    }
    const refused = await artifactCmd(scoped, [
      "adopt",
      "hero-refresh",
      "--into",
      "website",
      "--if-match",
      next.source,
      "--target-revision",
      next.target,
    ])
    expect(refused.ok).toBe(false)
    expect(!refused.ok && refused.error.message).toContain("Workflow drafts fold")
  } finally {
    await f.w.cleanup()
  }
})
