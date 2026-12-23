import { beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { startCockpit } from "../helpers/cockpit.ts"
import { terminalSession } from "../helpers/terminal-session.ts"
import { ensureBuilt } from "../helpers/tmpRepo.ts"

beforeAll(ensureBuilt)

test("screenless utilities retain settings, lessons, task comments and artifact reading", async () => {
  const f = await terminalSession()
  const { repo } = f
  repo.env.SSH_CONNECTION = "127.0.0.1 5000 127.0.0.1 22"
  const server = await startCockpit(repo)
  try {
    expect((await repo.run(["settings", "get", "answers"])).json.value).toBe("app")
    expect((await repo.run(["settings", "set", "answers", "terminal"])).json.ok).toBe(true)
    expect((await repo.run(["settings", "set", "notifications.gateOpened", "false"])).json.ok).toBe(
      true,
    )
    expect((await repo.run(["settings", "get"])).json).toMatchObject({
      answers: "terminal",
      notifications: { gateOpened: false },
    })
    const made = await repo.run(["task", "start", "inspect terminal utilities"])
    expect(made.json.ok, `${made.code} ${made.stdout} ${made.stderr}`).toBe(true)
    expect((await repo.run(["tasks"])).json.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ task: made.json.task, answers: "terminal" }),
      ]),
    )
    const saved = await repo.run([
      "memory",
      "store",
      "--title",
      "Parser keys",
      "--content",
      "Include a schema revision in cache keys.",
      "--kind",
      "pattern",
    ])
    expect(saved.json.ok, saved.stdout).toBe(true)
    const old = (saved.json.record as { id: string }).id
    const updated = await repo.run([
      "memory",
      "store",
      "--title",
      "Parser schema keys",
      "--content",
      "Cache keys include both parser and schema revisions.",
      "--replaces",
      old,
    ])
    expect(updated.json.ok, updated.stdout).toBe(true)
    const fresh = (updated.json.record as { id: string }).id
    expect((await repo.run(["memory", "read", fresh])).json.content).toBe(
      "Cache keys include both parser and schema revisions.",
    )
    expect((await repo.run(["memory", "read", old])).json.state).toBe("retired")
    const rows = (await server.json("/api/tasks")).tasks as { id: string }[]
    const id = rows[0]?.id as string
    expect(
      (
        await server.api(`/api/tasks/${encodeURIComponent(id)}/comments`, {
          method: "PUT",
          body: JSON.stringify({
            doc: "01-plan.md",
            comments: [{ quote: "utilities", remark: "Keep the settings command available." }],
          }),
        })
      ).status,
    ).toBe(200)
    const comments = (await repo.run(["comments", "take"])).json.comments as {
      id: string
      remark: string
    }[]
    expect(comments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ remark: "Keep the settings command available." }),
      ]),
    )
    expect(
      (
        await repo.run([
          "comments",
          "resolve",
          comments[0]?.id as string,
          "--answer",
          "Covered by the utility journey.",
        ])
      ).json.ok,
    ).toBe(true)
    const doc = await repo.run(["read", "01-plan.md", "--lead"])
    expect(doc.json.printed).toContain("terminal utilities")
    expect(
      (await repo.run(["artifact", "new", "utilities", "--folder", "--project"])).json.ok,
    ).toBe(true)
    await Bun.write(
      join(repo.repo, "docs/artifacts/utilities/index.html"),
      '<!doctype html><title>Utilities</title><section id="save"><h1>Utilities</h1><button>Save settings</button></section>',
    )
    const artifact = await repo.run(["artifact", "show", "utilities", "--open", "--terminal"], {
      env: { QUALITYLAYER_CHROME: "none" },
    })
    expect(artifact.json.printed).toContain("Save settings")
    expect(artifact.json.message).toContain("Chrome or Chromium")
    expect(artifact.json.opened).toBeUndefined()
    const comment = [
      "artifact",
      "comments",
      "add",
      "utilities",
      "--page",
      "index",
      "--section",
      "save",
      "--asked",
      "Rename Save settings to Save changes",
    ]
    // Standalone artifact feedback is retired: the words of the person do not change that.
    await f.user("Rename Save settings to Save changes")
    const retired = await repo.run(comment)
    expect(retired.json.ok).toBe(false)
    expect(retired.stdout).toContain("retired")
    expect(
      (await repo.run(["read", "artifact", "utilities", "--page", "index"])).json.printed,
    ).toContain("Save settings")
    expect(await Bun.file(f.witnesses).exists()).toBe(false)
  } finally {
    await server.kill()
    repo.cleanup()
  }
})
