import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createElement } from "react"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { designCmd } from "../../src/cli/commands/design.ts"
import { productCmd } from "../../src/cli/commands/product.ts"
import { qualityCmd } from "../../src/cli/commands/quality.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { checkArtifactSource } from "../../src/core/artifact/check.ts"
import { checkProjectQuality } from "../../src/core/code-quality/project.ts"
import type { QualityFinding, QualityResult } from "../../src/core/code-quality/types.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { parseInvocation } from "../../src/main-dispatch.ts"
import { phaseText, schemaText, templateText } from "../../src/workflow/assets.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const rtl = await mountDom()
const { AddProject } = await import("../../src/ui/sidebar/AddProject.tsx")

const cleanupPaths: string[] = []
const cleanupRepos: TmpRepo[] = []

afterEach(async () => {
  rtl.cleanup()
  for (const repo of cleanupRepos.splice(0)) repo.cleanup()
  for (const dir of cleanupPaths.splice(0)) await rm(dir, { recursive: true, force: true })
})
afterAll(() => unmountDom(rtl))

describe("2. product and design subcommand --help", () => {
  test("product <subcommand> --help and design <subcommand> --help return subcommand usage without running", async () => {
    const ctx = { ...memCtx().ctx, makekitApp: async () => "/fixture/MakeKit.app" }
    const productCases = [
      ["import-makekit", "--help", "qualitylayer product import-makekit <folder>"],
      ["prd", "--help", "qualitylayer product prd <sync|list>"],
      ["check", "--help", "qualitylayer product check"],
      ["check", "-h", "qualitylayer product check"],
    ] as const
    for (const [sub, flag, expected] of productCases) {
      const res = await productCmd(ctx, [sub, flag])
      expect(res.ok).toBe(true)
      if (res.ok) expect((res.data as { usage: string }).usage).toContain(expected)
    }

    const designCases = [
      ["apply", "--help", "qualitylayer design apply <artifact> --ops <file.json>"],
      ["check", "--help", "qualitylayer design check <artifact>"],
      ["export", "--help", "qualitylayer design export <artifact>"],
      ["export", "-h", "qualitylayer design export <artifact>"],
    ] as const
    for (const [sub, flag, expected] of designCases) {
      const res = await designCmd(ctx, [sub, flag])
      expect(res.ok).toBe(true)
      if (res.ok) expect((res.data as { usage: string }).usage).toContain(expected)
    }
  })
})

describe("3. task set --task <slug> support", () => {
  test("task set accepts --task <slug> and --task=<slug> directly and via parseInvocation", async () => {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "Named target task", { type: "feature" })

    const direct = await taskCmd(mem.ctx, ["set", "ui=true", "type=bugfix", "--task", task.slug])
    expect(direct.ok).toBe(true)
    if (direct.ok) expect(direct.data).toMatchObject({ task: task.slug, ui: true, type: "bugfix" })

    const equalsForm = await taskCmd(mem.ctx, ["set", "ui=false", `--task=${task.slug}`])
    expect(equalsForm.ok).toBe(true)
    if (equalsForm.ok) expect(equalsForm.data).toMatchObject({ task: task.slug, ui: false })

    const missingSlug = await taskCmd(mem.ctx, ["set", "ui=true", "--task"])
    expect(missingSlug.ok).toBe(false)
    if (!missingSlug.ok) expect(missingSlug.error.message).toContain("--task needs a task slug")

    const parsed = parseInvocation(
      ["task", "set", "ui=true", `--task=${task.slug}`],
      mem.ctx,
      new Set(),
    )
    expect(parsed.ctx.invocationTask).toBe(task.slug)
    expect(parsed.rest).toEqual(["set", "ui=true"])
  })
})

describe("5. Artifact CLI, guide, check, library and template fixes", () => {
  test("artifact source check uses 1280 default width and hints source-preview headers on fetch", () => {
    const html =
      '<!doctype html><html lang="en"><head><title>Preview</title><meta name="description" content="Sample"></head><body><script>fetch("/api/items")</script></body></html>'
    const checked = checkArtifactSource(html)
    expect(checked.then_do).toContain("Render at 1280 and 390")
    expect(checked.then_do).toContain("artifact shot --matrix")
    const localAsset = checked.findings.find((f) => f.rule === "local-assets")
    expect(localAsset?.message).toContain("ql:source-digest")
    expect(localAsset?.message).toContain('class="source-preview"')
  })

  test("artifact guide and template reflect source-digest and lang note", () => {
    const guide = phaseText("artifact-authoring") ?? ""
    expect(guide).toContain("prints the product documents and tokens in full")
    expect(guide).toContain("standalone project artifact")
    expect(guide).toContain("ql:source-digest")
    expect(guide).toContain('class="source-preview"')

    const tmpl = templateText("artifact") ?? ""
    expect(tmpl).toContain('<html lang="en"><!-- Set lang to match the page\'s language. -->')
  })

  test("artifact library inspect|delete on a --project draft names docs/artifacts path and move", async () => {
    const repo = await tmpRepo()
    cleanupRepos.push(repo)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const draftDir = join(repo.repo, "docs", "artifacts", "my-draft")
    await mkdir(draftDir, { recursive: true })
    await writeFile(
      join(draftDir, "index.html"),
      '<!doctype html><html lang="en"><head><title>My Draft</title><meta name="description" content="Draft"></head><body><main>Hi</main></body></html>',
    )

    const inspected = await artifactCmd(ctx, ["library", "inspect", "my-draft"])
    expect(inspected.ok).toBe(false)
    if (!inspected.ok) {
      expect(inspected.error.message).toContain("docs/artifacts/my-draft/index.html")
      expect(inspected.error.message).toContain("qualitylayer artifact inspect my-draft --project")
    }

    const deleted = await artifactCmd(ctx, ["library", "delete", "my-draft"])
    expect(deleted.ok).toBe(false)
    if (!deleted.ok) {
      expect(deleted.error.message).toContain("docs/artifacts/my-draft/index.html")
      expect(deleted.error.message).toContain("qualitylayer artifact delete my-draft --project")
    }
  })

  test("artifact list omits stale standalone comments on project artifacts", async () => {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    await mem.ctx.fs.writeFile(
      join(repo.data.root, "docs", "artifacts", "stale.html"),
      '<!doctype html><html lang="en"><head><title>Stale</title><meta name="description" content="Test"></head><body><main>Hi</main></body></html>',
    )
    // Seed a legacy retired project-artifact comment file.
    await mem.ctx.fs.atomicWrite(
      join(mem.ctx.home, "projects", repo.data.id, "artifacts", "comments.json"),
      JSON.stringify([
        { id: "c1", n: 1, file: "docs/artifacts/stale.html", remark: "Old note", created: 1 },
      ]),
    )
    const listed = await artifactCmd(mem.ctx, ["list", "--project"])
    expect(listed.ok).toBe(true)
    if (listed.ok) {
      const rows = (listed.data as { project_artifacts: { name: string; comments: number }[] })
        .project_artifacts
      expect(rows.find((r) => r.name === "stale")?.comments).toBe(0)
    }
  })
})

describe("6. question batch and Plan brief/schema wording", () => {
  test("question ask --batch reconciles turn ending with background waiter", async () => {
    const mem = memCtx()
    const repo = await resolveRepo(mem.ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    const task = await createTask(mem.ctx, repo.data, "Check batch reply wording", {
      type: "feature",
    })
    await patchReadme(mem.ctx, task, { answers: "app" })
    const res = await questionCmd(mem.ctx, [
      "ask",
      "--batch",
      JSON.stringify({
        id: "b-wording",
        questions: [
          { id: "q1", question: "Pick one?", choices: ["A", "B"], recommended: 0, points: [1] },
        ],
      }),
    ])
    expect(res.ok).toBe(true)
    if (res.ok) {
      const replyText = String((res.data as Record<string, unknown>).then_do)
      expect(replyText).toContain("Questions are open in the App")
    }
  })

  test("plan schemas clarify Project checks line", () => {
    for (const schemaName of ["plan", "plan-bugfix", "plan-adopted"]) {
      const parsed = JSON.parse(schemaText(schemaName) ?? "{}") as {
        sections: { heading: string; hint?: string }[]
      }
      const checks = parsed.sections.find((s) => s.heading === "Checks")
      expect(checks?.hint).toContain("on the same line as `**Project checks:**`")
    }
  })
})

describe("7. quality check pre-existing qlty:file-complexity and summary counts", () => {
  test("classifies pre-existing qlty:file-complexity against HEAD as known or worsened, not new", async () => {
    const repo = await tmpRepo()
    cleanupRepos.push(repo)
    const binary = join(repo.root, "fake-qlty")
    await writeFile(binary, "fixture binary")
    await mkdir(join(repo.repo, "src"), { recursive: true })
    await writeFile(join(repo.repo, "src", "big.ts"), "export const v = 1\n")
    await repo.git(["add", "src/big.ts"])
    await repo.git(["commit", "-qm", "commit big file"])
    await writeFile(join(repo.repo, "src", "big.ts"), "export const v = 2\n")

    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const makeComplexity = (actual: number): QualityFinding => ({
      id: "native-fc",
      rule: "qlty:file-complexity",
      path: "src/big.ts",
      line: 1,
      endLine: 1,
      message: `High file complexity (${actual})`,
      actual,
      threshold: 100,
    })

    // Working tree has complexity 120; HEAD also had complexity 120 -> "known", not "new".
    const unchanged = await checkProjectQuality(
      ctx,
      { paths: ["src/big.ts"] },
      {
        binary,
        run: async (input): Promise<QualityResult> => {
          const text = await readFile(join(input.root, "src/big.ts"), "utf8")
          const actual = text.includes("v = 1") ? 120 : 120
          return {
            status: "complete",
            findings: [makeComplexity(actual)],
            elapsedMs: 1,
            version: "1",
          }
        },
      },
    )
    expect(unchanged.status).toBe("complete")
    expect(unchanged.findings[0]?.state).toBe("known")

    // Edit again and increase complexity to 135 -> "worsened" against prior report (not "new").
    await writeFile(join(repo.repo, "src", "big.ts"), "export const v = 3\n")
    const worsened = await checkProjectQuality(
      ctx,
      { paths: ["src/big.ts"] },
      {
        binary,
        run: async (): Promise<QualityResult> => ({
          status: "complete",
          findings: [makeComplexity(135)],
          elapsedMs: 1,
          version: "1",
        }),
      },
    )
    expect(worsened.findings[0]?.state).toBe("worsened")

    // CLI quality check includes concise counts alongside needsReview.
    const cliReply = await qualityCmd(ctx, ["check", "src/big.ts"], {
      scan: async () => worsened,
    })
    expect(cliReply.ok).toBe(true)
    if (cliReply.ok) {
      expect(cliReply.data).toMatchObject({
        needsReview: 1,
        counts: { total: 1, new: 0, worsened: 1, known: 0, acknowledged: 0 },
      })
    }
  })
})

describe("8. Browser App Add a project typed absolute path entry", () => {
  test("local browser AddProject allows typing an absolute path in the folder search box", async () => {
    const projectFolder = mock(async (path?: string) => ({
      path: path ?? "/tmp/acme-insights-demo",
      parent: "/tmp",
      directories: [],
      truncated: false,
      checkout: path ?? "/tmp/acme-insights-demo",
      canInitialize: false,
    }))
    const chooseProjectFolder = mock(async (path: string) => ({
      project: { id: "acme", name: "acme-insights-demo", paths: [path], lastSeen: 1 },
      path,
    }))
    const view = rtl.render(
      createElement(AddProject, {
        projects: [],
        folderApi: { projectFolder, chooseProjectFolder },
        canChoose: true,
        anchor: null,
        compact: false,
        onClose: () => {},
        onAdd: async () => {},
      }),
    )
    rtl.fireEvent.click(view.getByRole("combobox", { name: "Project / folder" }))
    const search = await view.findByLabelText("Search projects or folders")
    expect(view.getByText(/Type an absolute path to use another folder/)).toBeTruthy()
    rtl.fireEvent.change(search, { target: { value: "/Users/max/repos/acme-insights-demo" } })
    const addOption = await view.findByRole("option", { name: /Add this project/ })
    rtl.fireEvent.click(addOption)
    await rtl.waitFor(() =>
      expect(projectFolder).toHaveBeenCalledWith("/Users/max/repos/acme-insights-demo"),
    )
    await rtl.waitFor(() =>
      expect(chooseProjectFolder).toHaveBeenCalledWith(
        "/Users/max/repos/acme-insights-demo",
        false,
      ),
    )
    await rtl.waitFor(() =>
      expect(view.getByTestId("add-project").getAttribute("data-step")).toBe("name"),
    )
  })
})

describe("9. install.sh SC2337 fix", () => {
  test("install.sh avoids piped grep -q under pipefail and passes shellcheck", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ql-shellcheck-"))
    cleanupPaths.push(dir)
    const scriptPath = join(import.meta.dir, "..", "..", "..", "install.sh")
    const text = await readFile(scriptPath, "utf8")
    expect(text).not.toContain("uname -r | grep -qi microsoft")
    expect(text).toContain('grep -qi microsoft <<<"$(uname -r)"')
    const check = Bun.spawnSync(["shellcheck", scriptPath])
    expect(check.stderr.toString() + check.stdout.toString()).toBe("")
    expect(check.exitCode).toBe(0)
  })
})
