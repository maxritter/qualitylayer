// The Plan's pictures with a real headless Chrome (12.9): an artifact drawn only by its script is
// captured fully rendered, a page that draws nothing is refused as blank, and the export ships the
// Plan's own picture and lists every diagram it could not draw. Skipped where no Chrome is installed.

import { afterEach, expect, test } from "bun:test"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { chromeRenderer, mermaidBundle } from "../../src/cli/commands/plan-export.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { capturePlanAssets } from "../../src/core/plan-assets.ts"
import { exportPlan } from "../../src/core/plan-export.ts"
import { pictureProblem } from "../../src/core/plan-export-picture.ts"
import { createTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { findChrome } from "../helpers/chrome.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

// An artifact that draws after load names what "ready" means, as the artifact contract asks: the
// renderer waits for that element before it shoots (render.ts shootOne).
const scripted = `<!doctype html><title>Usage meter</title><meta name="viewport" content="width=900"><meta name="ql:ready-selector" content="#root h1">
<body><main id="root"></main><script>
setTimeout(() => {
  const root = document.getElementById("root")
  root.innerHTML = '<h1 style="font:600 32px system-ui">Usage this month</h1>' +
    '<div style="height:120px;width:640px;background:linear-gradient(90deg,#2563eb 62%,#e5e7eb 0)"></div>' +
    '<p style="font:16px system-ui">62 % of the 10 000 request limit</p>'
}, 150)
</script></body>`
const empty = `<!doctype html><title>Nothing</title><body><script>document.body.style.background="#fff"</script></body>`

test.skipIf(findChrome() === null)(
  "an artifact drawn by its script is captured rendered; a blank one is refused; the export ships the picture",
  async () => {
    repo = await tmpRepo()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(ctx, ref.data, "Pictures in Chrome", { type: "feature" })
    await mkdir(join(task.dir, "artifacts"), { recursive: true })
    await writeFile(join(task.dir, "artifacts/meter.html"), scripted)
    await writeFile(join(task.dir, "artifacts/nothing.html"), empty)
    // The Plan's body; its frontmatter (the task's identity) stays as the task wrote it.
    const planFile = join(task.dir, "01-plan.md")
    await writeFile(
      planFile,
      replaceBody(
        await readFile(planFile, "utf8"),
        [
          "# Plan",
          "",
          "<!-- ql:artifact meter -->",
          "<!-- /ql:artifact -->",
          "",
          "The meter shows this month's requests against the plan limit.",
          "",
          "<!-- ql:artifact nothing -->",
          "<!-- /ql:artifact -->",
          "",
          "```mermaid",
          "flowchart LR",
          "  request --> meter --> ledger",
          "```",
          "",
        ].join("\n"),
      ),
    )
    const render = chromeRenderer(ctx)
    const captured = await capturePlanAssets(ctx, task, render)
    const meter = captured.find((c) => c.ref === "meter")
    const nothing = captured.find((c) => c.ref === "nothing")
    // The reason is part of the failure, so a run that fails says why.
    expect({ status: meter?.status, reason: meter?.reason }).toEqual({
      status: "captured",
      reason: undefined,
    })
    const picture = await readFile(join(task.dir, meter?.file ?? "missing"))
    expect(pictureProblem(picture)).toBeNull()
    expect(picture.readUInt32BE(16)).toBeGreaterThan(300)
    expect(nothing?.status).toBe("failed")
    expect(nothing?.reason ?? "").not.toBe("")
    expect(nothing?.file).toBeUndefined()

    const out = join(repo.root, "export")
    const result = await exportPlan(ctx, task, { out, render, mermaidScript: mermaidBundle })
    const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8")) as {
      complete: boolean
      assets: { ref: string; status: string; reason?: string; file?: string }[]
    }
    const shipped = manifest.assets.find((a) => a.ref === "meter")
    expect(shipped?.status).toBe("copied")
    expect(await readFile(join(out, shipped?.file ?? "missing"))).toEqual(picture)
    // The blank artifact fails the export loudly; a diagram is drawn or names why not.
    expect(result.ok).toBe(false)
    expect(manifest.complete).toBe(false)
    expect(manifest.assets.find((a) => a.ref === "nothing")?.status).toBe("failed")
    const diagram = manifest.assets.find((a) => a.ref === "diagram-1")
    expect(["captured", "failed"]).toContain(diagram?.status ?? "")
    if (diagram?.status === "failed") expect(diagram.reason ?? "").not.toBe("")
    else expect(pictureProblem(await readFile(join(out, diagram?.file ?? "missing")))).toBeNull()
    const plan = await readFile(join(out, "01-plan.md"), "utf8")
    expect(plan).toContain(`![Usage meter](${shipped?.file})`)
    expect(plan).toContain("The meter shows this month's requests against the plan limit.")
  },
)
