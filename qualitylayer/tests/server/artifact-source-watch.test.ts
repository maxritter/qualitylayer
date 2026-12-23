import { expect, test } from "bun:test"
import { utimes } from "node:fs/promises"
import { join } from "node:path"
import type { LastingArtifact } from "../../src/core/artifact/format.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { artifactsOverview } from "../../src/server/artifact-library.ts"
import { classify, Hub, type StreamEvent, startWatching } from "../../src/server/watch.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"

test("registered source dependencies and registry edits notify the mounted Artifacts stream", async () => {
  const w = await world()
  let stop: (() => void) | undefined
  try {
    const repo = await w.repo("source-watch")
    await repo.write({
      ".qualitylayer/artifacts/app-model/artifact.json": config({ source: "prototype" }),
      "prototype/index.html": page("Home"),
      "prototype/pages.jsx": "window.Page = 1",
      "prototype/model.css": "body{color:black}",
    })
    await registerProject(repo.ctx, repo.ref)
    await utimes(join(repo.dir, "prototype/index.html"), new Date(), new Date(Date.now() + 10_000))
    const listed = async () => {
      const overview = await artifactsOverview(repo.ctx)
      if (!overview.ok) throw new Error(overview.error.message)
      return overview.data.projects[0]?.lasting[0] as LastingArtifact
    }
    const before = await listed()
    const hub = new Hub(),
      events: StreamEvent[] = []
    const unsubscribe = hub.subscribe((event) => events.push(event))
    stop = await startWatching(repo.ctx, hub)
    const wait = async (file: string) => {
      const deadline = Date.now() + 20_000
      while (
        !events.some((event) => event.type === "artifact-changed" && event.path?.endsWith(file)) &&
        Date.now() < deadline
      )
        await Bun.sleep(25)
      expect(
        events.some((event) => event.type === "artifact-changed" && event.path?.endsWith(file)),
        JSON.stringify(events),
      ).toBe(true)
    }
    await repo.write({ "prototype/pages.jsx": "window.Page = 2" })
    await wait("pages.jsx")
    const after = await listed()
    expect(after.updated).toBe(before.updated)
    expect(after.revision).not.toBe(before.revision)
    await repo.write({ "prototype/model.css": "body{color:blue}" })
    await wait("model.css")
    await repo.write({ "prototype/index.html": page("Home changed") })
    await wait("index.html")
    await repo.write({
      ".qualitylayer/artifacts/app-model/artifact.json": config({
        source: "prototype",
        title: "Updated model",
      }),
    })
    await wait("artifact.json")
    expect(classify(join(repo.dir, ".qualitylayer/artifacts/app-model/artifact.json"))).toBe(
      "artifact-changed",
    )
    unsubscribe()
  } finally {
    stop?.()
    await Bun.sleep(50)
    await w.cleanup()
  }
}, 15_000)
