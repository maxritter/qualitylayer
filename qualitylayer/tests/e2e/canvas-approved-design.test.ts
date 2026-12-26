import { expect, test } from "bun:test"
import { join } from "node:path"
import type { CanvasDocument } from "../../src/core/artifact/canvas-types.ts"
import { findChrome } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { present } from "../helpers/present"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { seedPlanWithArtifact } from "../helpers/taskWalk.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const chrome = findChrome()
test.skipIf(!chrome)(
  "A21 keeps the approved control and transition frozen and records a visible amendment for the edited variation",
  async () => {
    const repo = await tmpRepo()
    let server: Awaited<ReturnType<typeof startCockpit>> | undefined
    try {
      repo.env.QUALITYLAYER_CHROME = chrome as string
      const started = await repo.run(["task", "start", "Compare departures", "--app"])
      const slug = String(started.json.task)
      const dir = await seedPlanWithArtifact(repo, slug)
      const file = "artifacts/booking.html"
      const original =
        '<html lang="en"><title>Booking</title><body><main id="first" data-screen-label="Walks"><h1>Overview</h1></main><main id="second" data-ql-state="Confirmed" data-screen-label="Confirmed"><button>Back to walks</button></main></body></html>'
      await Bun.write(join(dir, file), original)
      const plan = join(dir, "01-plan.md")
      await Bun.write(
        plan,
        (await Bun.file(plan).text()).replace(
          "ql:artifact builder-editor",
          `ql:artifact ${file}#second`,
        ),
      )
      server = await startCockpit(repo)
      const id = ((await server.json("/api/tasks")).tasks as { id: string }[])[0]?.id
      if (!id) throw Error("Missing task")
      const url = `/api/tasks/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(file)}`
      const post = async (path: string, body: unknown) =>
        (await (
          await present(server, "server").api(url + path, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          })
        ).json()) as CanvasDocument & { ok: boolean; error?: { message: string }; file?: string }
      const doc = (await server.json(`${url}/canvas`)) as unknown as CanvasDocument
      const element = doc.screens.find((s) => s.id === "second")?.elements[0]?.id
      const placed = await post("/canvas", {
        kind: "place",
        from: "main",
        section: "second",
        state: "Confirmed",
        expected: doc.revision,
        sourceRevision: doc.sourceRevision,
      })
      const frame = placed.frames.at(-1)?.id
      const link = { kind: "link", frame, element, target: "main", expected: placed.revision }
      const linked = await post("/canvas", link)
      expect(linked.links[0]?.target).toBe("main")
      const built = await runAgent(repo, "", { build: true, stopAt: "implement" })
      expect(built.final.json.ok, JSON.stringify(built.final.json).slice(0, 700)).toBe(true)
      const text = {
        kind: "edit",
        frame,
        element,
        text: "Compare departures",
        expected: linked.revision,
        sourceRevision: doc.sourceRevision,
      }
      expect((await post("/canvas", text)).error?.message).toContain("amendment")
      expect(
        (await post("/canvas", { ...link, target: "", expected: linked.revision })).error?.message,
      ).toContain("amendment")
      const draft = await post("/canvas", {
        ...text,
        kind: "recover",
        revision: doc.sourceRevision,
      })
      const target = draft.frames.at(-1)
      const variation = draft.variations.at(-1)
      expect(variation?.html).toContain(">Compare departures<")
      const moved = await post("/canvas", {
        ...link,
        frame: target?.id,
        target: frame,
        expected: draft.revision,
      })
      expect(moved.links.find((l) => l.frame === target?.id)?.target).toBe(frame)
      expect(moved.links.find((l) => l.frame === frame)?.target).toBe("main")
      const saved = await post("/selection", {
        frame: target?.id,
        revision: variation?.revision,
        expected: moved.revision,
        evidence: [],
      })
      expect(saved.ok, JSON.stringify(saved.error)).toBe(true)
      const before = await Bun.file(plan).text()
      expect(before).toContain(`${file}#second`)
      await Bun.write(plan, before.replace(`${file}#second`, String(saved.file)))
      const note =
        "Use the Confirmed variation with Compare departures and the corrected return target."
      const result = await repo.run([
        "plan",
        "amend",
        "--by",
        "agent",
        "--note",
        note,
        "--task",
        slug,
      ])
      expect(result.json.ok, JSON.stringify(result.json).slice(0, 700)).toBe(true)
      expect(await Bun.file(join(dir, "agents/02-implement.md")).text()).toContain(note)
      expect(await Bun.file(plan).text()).toContain(String(saved.file))
      expect(await Bun.file(join(dir, file)).text()).toBe(original)
    } finally {
      await server?.stop()
      repo.cleanup()
    }
  },
)
