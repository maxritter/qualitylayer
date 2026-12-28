// `plan export` (core/plan-export.ts): the Plan as a folder readable outside QualityLayer. Each test
// uses a real temporary repository and task, and a fake renderer in place of Chrome.

import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { crc32, deflateSync, inflateSync } from "node:zlib"
import { planCmd } from "../../src/cli/commands/plan.ts"
import { classicMermaid } from "../../src/core/diagram-drawing-page.ts"
import { approvalFields } from "../../src/core/gate/revision.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import {
  type ExportedAsset,
  exportPlan,
  type PlanExport,
  type Renderer,
  type RenderJob,
} from "../../src/core/plan-export.ts"
import { pictureProblem } from "../../src/core/plan-export-picture.ts"
import { ORIGINAL_FILE } from "../../src/core/task/adoption.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { NO_CHROME } from "../../src/server/render.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

type Pixel = [number, number, number, number]

/** PNG samples, RGBA by default; filter 1 exercises decoding differences from the left neighbour. */
function png(
  width: number,
  height: number,
  pixel: (x: number, y: number) => Pixel,
  filter = 0,
  colourType: 0 | 2 | 3 | 4 | 6 = 6,
  extra: { type: string; data: Buffer }[] = [],
) {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([length, type, data, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = colourType
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colourType]
  const rows: number[] = []
  for (let y = 0; y < height; y++) {
    const row = Array.from({ length: width }, (_, x) => pixel(x, y).slice(0, channels)).flat()
    rows.push(
      filter,
      ...row.map((v, i) =>
        filter === 1 && i >= channels ? (v - (row[i - channels] ?? 0)) & 255 : v,
      ),
    )
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...extra.map(({ type, data }) => chunk(type, data)),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
const drawing = (seed: number) => png(4, 4, (x, y) => [x * 60, y * 60, seed & 255, 255])
const blank = () => png(3, 3, () => [250, 250, 250, 255])

/** The fake Chrome: a page holding FAIL-ME fails, one holding BLANK-ME draws one colour, others draw. */
function fakeRenderer(calls: RenderJob[] = []): Renderer {
  return async (jobs) => {
    calls.push(...jobs)
    return jobs.map((job) =>
      job.html.includes("FAIL-ME")
        ? new Error("the page raised an error")
        : job.html.includes("BLANK-ME")
          ? blank()
          : drawing(job.html.length),
    )
  }
}
const SCRIPT = "globalThis.mermaidLoaded=1;var m={};\nexport{m as default};\n"
const page = (title: string, body = "<p>Pay</p>", width = 800) =>
  `<!doctype html><title>${title}</title><meta name="viewport" content="width=${width}">${body}`

async function fixture() {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(ctx, ref.data, "Export me", { type: "feature" })
  // Each test writes the Plan it exports over the one the new task starts with.
  const write = async (name: string, text: string | Uint8Array) => {
    await mkdir(join(task.dir, name, ".."), { recursive: true })
    await writeFile(join(task.dir, name), text)
  }
  return { ctx, task, write, out: join(repo.root, "export") }
}

const exported = async (out: string, name: string) => readFile(join(out, name), "utf8")
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const manifestOf = async (out: string) =>
  JSON.parse(await exported(out, "manifest.json")) as {
    plan: string
    task: string
    approval: string
    complete: boolean
    files: { name: string; sha256: string }[]
    assets: ExportedAsset[]
  }
const treeOf = async (dir: string) => (await readdir(dir, { recursive: true })).sort()

async function exportOk(
  ctx: Awaited<ReturnType<typeof fixture>>["ctx"],
  task: Task,
  out: string,
  options: Partial<Parameters<typeof exportPlan>[2]> = {},
): Promise<PlanExport> {
  const result = await exportPlan(ctx, task, {
    out,
    render: fakeRenderer(),
    mermaidScript: async () => SCRIPT,
    ...options,
  })
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

test("artifact captions remove either local notice and preserve a long whitespace run before other text", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("artifacts/checkout.html", page("Checkout"))
  const planWith = (fallback: string) =>
    `# Plan\n\n<!-- ql:artifact checkout -->\n${fallback}\n<!-- /ql:artifact -->\n`
  await write(
    "01-plan.md",
    planWith("Before.\nShown in QualityLayer, on the author’s Mac only.\nAfter."),
  )
  await exportOk(ctx, task, out)
  const captured = await exported(out, "01-plan.md")
  expect(captured).toContain("Before.\nAfter.")
  expect(captured).not.toContain("on the author’s Mac only")

  const other = `Before.${" ".repeat(24_000)}Shown in QualityLayer, on the author's Mac elsewhere.\nAfter.`
  await write("01-plan.md", planWith(other))
  const second = join(repo.root, "other-caption-export")
  await exportOk(ctx, task, second)
  expect(await exported(second, "01-plan.md")).toContain(other)
})

test("the exported Plan swaps live blocks for pictures and keeps the rest byte for byte", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("artifacts/checkout.html", page("Checkout"))
  await write("artifacts/settings.html", page("Settings", "<p>Prefs</p>", 1000))
  await write("images/old.png", drawing(7))
  const mermaid = "flowchart LR\n  a --> b"
  const plan = [
    "---",
    "task: export-me",
    "approved: false",
    "---",
    "# Plan",
    "",
    "Intro text with `![code](not-an-image.png)` untouched.",
    "",
    "<!-- ql:artifact checkout -->",
    "**Artifact: Checkout.** Shows the pay step. Shown in QualityLayer, on the author's Mac only.",
    "<!-- /ql:artifact -->",
    "",
    "<!-- ql:artifact settings#details -->",
    "<!-- /ql:artifact -->",
    "",
    "```mermaid",
    mermaid,
    "```",
    "",
    'Before: ![The old screen](images/old.png) and again ![](images/old.png "Old").',
    "",
    "Last line.",
    "",
  ].join("\n")
  await write("01-plan.md", plan)
  const before = await treeOf(task.dir)
  const planBefore = await readFile(join(task.dir, "01-plan.md"), "utf8")
  const calls: RenderJob[] = []

  const data = await exportOk(ctx, task, out, { render: fakeRenderer(calls) })

  expect(await exported(out, "01-plan.md")).toBe(
    [
      "---",
      "task: export-me",
      "approved: false",
      "---",
      "# Plan",
      "",
      "Intro text with `![code](not-an-image.png)` untouched.",
      "",
      "![Checkout](assets/checkout.png)",
      "",
      "*Checkout — captured state: default view; the current draft, not approved yet. Behaviour is described in the Plan text.*",
      "",
      "**Artifact: Checkout.** Shows the pay step.",
      "",
      "![Settings](assets/settings-details.png)",
      "",
      "*Settings — captured state: #details; the current draft, not approved yet. Behaviour is described in the Plan text.*",
      "",
      "```mermaid",
      mermaid,
      "```",
      "",
      "![Diagram 1](assets/diagram-1.png)",
      "",
      "",
      'Before: ![The old screen](assets/old.png) and again ![](assets/old.png "Old").',
      "",
      "Last line.",
      "",
    ].join("\n"),
  )
  expect(await treeOf(out)).toEqual(
    [
      "01-plan.md",
      "assets",
      "assets/checkout.png",
      "assets/diagram-1.png",
      "assets/old.png",
      "assets/settings-details.png",
      "manifest.json",
    ].sort(),
  )
  expect(await readFile(join(out, "assets/old.png"))).toEqual(
    Buffer.from(await readFile(join(task.dir, "images/old.png"))),
  )

  // One browser draws every artifact and diagram, each at its own width, a section on its own; a
  // diagram is taken of its drawing and margin only.
  expect(calls.map((c) => [c.width, c.section])).toEqual([
    [800, undefined],
    [1000, "details"],
    [1000, "picture"],
  ])
  expect(calls[2]?.html).toContain("mermaidLoaded=1;var m={};\n\nglobalThis.__qlMermaid=m;")
  expect(calls[2]?.html).not.toContain("export{")

  const manifest = await manifestOf(out)
  expect(manifest).toMatchObject({
    plan: "01-plan.md",
    task: task.slug,
    approval: "not-approved",
    complete: true,
  })
  expect(manifest.files.map((f) => f.name).sort()).toEqual(
    (await treeOf(out)).filter((n) => n !== "assets" && n !== "manifest.json"),
  )
  for (const file of manifest.files)
    expect(file.sha256).toBe(sha(await readFile(join(out, file.name))))
  // An artifact's asset records the revision of the source it was drawn from.
  expect(manifest.assets.slice(0, 2).map((a) => typeof a.revision)).toEqual(["string", "string"])
  expect(manifest.assets.map(({ revision: _revision, ...a }) => a)).toEqual([
    { ref: "checkout", status: "captured", file: "assets/checkout.png", state: "default view" },
    {
      ref: "settings#details",
      status: "captured",
      file: "assets/settings-details.png",
      state: "#details",
    },
    { ref: "diagram-1", status: "captured", file: "assets/diagram-1.png" },
    { ref: "images/old.png", status: "copied", file: "assets/old.png" },
  ])
  expect(data.assets).toEqual(manifest.assets)
  expect(data.approval).toBe("not-approved")

  // Nothing was written into the task.
  expect(await treeOf(task.dir)).toEqual(before)
  expect(await readFile(join(task.dir, "01-plan.md"), "utf8")).toBe(planBefore)
})

test("a captured picture of one colour, a failed page and a missing artifact stay text and are listed", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("artifacts/flat.html", page("Flat", "<p>BLANK-ME</p>"))
  await write("artifacts/broken.html", page("Broken", "<p>FAIL-ME</p>"))
  const plan = [
    "# Plan",
    "",
    "<!-- ql:artifact flat -->",
    "**Artifact: Flat.** Nothing to see.",
    "<!-- /ql:artifact -->",
    "",
    "<!-- ql:artifact broken -->",
    "<!-- /ql:artifact -->",
    "",
    "<!-- ql:artifact gone -->",
    "<!-- /ql:artifact -->",
    "",
    "```mermaid",
    "flowchart LR",
    "  FAIL-ME --> b",
    "```",
    "",
  ].join("\n")
  await write("01-plan.md", plan)

  const result = await exportPlan(ctx, task, {
    out,
    render: fakeRenderer(),
    mermaidScript: async () => SCRIPT,
  })

  expect(result).toEqual({
    ok: false,
    error: {
      code: "bad_args",
      message: `Exported with 4 assets not packaged: flat (failed: the picture is blank: every pixel is one colour), broken (failed: the page raised an error), gone (missing: The referenced artifact page does not exist.), diagram-1 (failed: the page raised an error). See ${join(out, "manifest.json")}.`,
    },
  })
  expect(await exported(out, "01-plan.md")).toBe(
    [
      "# Plan",
      "",
      "<!-- ql:artifact flat -->",
      "**Artifact: Flat.** Nothing to see.",
      "<!-- /ql:artifact -->",
      "*Artifact flat could not be captured: the picture is blank: every pixel is one colour.*",
      "",
      "<!-- ql:artifact broken -->",
      "<!-- /ql:artifact -->",
      "*Artifact broken could not be captured: the page raised an error.*",
      "",
      "<!-- ql:artifact gone -->",
      "<!-- /ql:artifact -->",
      "*Artifact gone could not be captured: The referenced artifact page does not exist.*",
      "",
      "```mermaid",
      "flowchart LR",
      "  FAIL-ME --> b",
      "```",
      "",
    ].join("\n"),
  )
  // Nothing was claimed as captured, and no picture was kept.
  expect(await treeOf(out)).toEqual(["01-plan.md", "manifest.json"])
  const manifest = await manifestOf(out)
  expect(manifest.complete).toBe(false)
  expect(manifest.assets.map((a) => [a.ref, a.status, a.file])).toEqual([
    ["flat", "failed", undefined],
    ["broken", "failed", undefined],
    ["gone", "missing", undefined],
    ["diagram-1", "failed", undefined],
  ])
})

test("without Chrome every artifact is failed with the reason and diagrams stay text; without a bundle the diagram says so", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("artifacts/checkout.html", page("Checkout"))
  await write(
    "01-plan.md",
    "# Plan\n\n<!-- ql:artifact checkout -->\n<!-- /ql:artifact -->\n\n```mermaid\nflowchart LR\n  a --> b\n```\n",
  )
  const noChrome: Renderer = async (jobs) => jobs.map(() => new Error(NO_CHROME))
  const result = await exportPlan(ctx, task, {
    out,
    render: noChrome,
    mermaidScript: async () => null,
  })
  expect(result.ok).toBe(false)
  const manifest = await manifestOf(out)
  expect(manifest.assets).toMatchObject([
    { ref: "checkout", status: "failed", reason: NO_CHROME },
    {
      ref: "diagram-1",
      status: "failed",
      reason: "the Mermaid bundle the App serves was not found or has an unexpected shape",
    },
  ])
  expect(await exported(out, "01-plan.md")).toBe(
    `# Plan\n\n<!-- ql:artifact checkout -->\n<!-- /ql:artifact -->\n*Artifact checkout could not be captured: ${NO_CHROME}.*\n\n\`\`\`mermaid\nflowchart LR\n  a --> b\n\`\`\`\n`,
  )
})

test("only regular image files inside the task are copied; links, escapes, symlinks and other types are left as written", async () => {
  const { ctx, task, write, out } = await fixture()
  const real = drawing(3)
  await write("images/real.png", real)
  await write("images/Same Name.JPG", drawing(4))
  await write("notes.txt", "text")
  await write("outside-source.png", drawing(5))
  await mkdir(join(repo.root, "elsewhere"), { recursive: true })
  await writeFile(join(repo.root, "elsewhere", "secret.png"), drawing(6))
  await symlink(join(repo.root, "elsewhere", "secret.png"), join(task.dir, "images", "link.png"))
  await symlink(join(repo.root, "elsewhere"), join(task.dir, "linked-dir"))
  const lines = [
    "![ok](images/real.png)",
    "![spaced](images/Same%20Name.JPG)",
    "![link](images/link.png)",
    "![through](linked-dir/secret.png)",
    "![up](../elsewhere/secret.png)",
    "![deep](images/../../elsewhere/secret.png)",
    "![web](https://example.com/a.png)",
    "![data](data:image/png;base64,AAAA)",
    `![abs](${join(repo.root, "elsewhere", "secret.png")})`,
    "![text](notes.txt)",
    "![none](images/none.png)",
    "![dir](images)",
  ]
  await write("01-plan.md", `# Plan\n\n${lines.join("\n\n")}\n`)

  const result = await exportPlan(ctx, task, { out, render: fakeRenderer() })

  expect(result.ok).toBe(false)
  expect(await exported(out, "01-plan.md")).toBe(
    `# Plan\n\n${[
      "![ok](assets/real.png)",
      "![spaced](assets/same-name.jpg)",
      ...lines.slice(2),
    ].join("\n\n")}\n`,
  )
  expect(await treeOf(out)).toEqual([
    "01-plan.md",
    "assets",
    "assets/real.png",
    "assets/same-name.jpg",
    "manifest.json",
  ])
  expect(await readFile(join(out, "assets/real.png"))).toEqual(real)
  const manifest = await manifestOf(out)
  expect(manifest.assets.map((a) => [a.ref, a.status])).toEqual([
    ["images/real.png", "copied"],
    ["images/Same%20Name.JPG", "copied"],
    ["images/link.png", "unsupported"],
    ["linked-dir/secret.png", "unsupported"],
    ["../elsewhere/secret.png", "unsupported"],
    ["images/../../elsewhere/secret.png", "unsupported"],
    ["https://example.com/a.png", "unsupported"],
    ["data:image/png;base64,AAAA", "unsupported"],
    [join(repo.root, "elsewhere", "secret.png"), "unsupported"],
    ["notes.txt", "unsupported"],
    ["images/none.png", "missing"],
    ["images", "unsupported"],
  ])
  expect(manifest.assets[2]?.reason).toBe("a symbolic link is not copied")
  expect(manifest.assets[4]?.reason).toBe("the image is outside the task folder")
  // Every refused or missing image leaves the export incomplete, each with its reason; nothing was
  // fetched or followed to package it.
  const message = result.ok === false ? result.error.message : ""
  expect(message).toStartWith("Exported with 10 assets not packaged: ")
  expect(message).toContain("images/link.png (unsupported: a symbolic link is not copied)")
  expect(message).toContain("images/none.png (missing: the file does not exist)")
  expect(manifest.complete).toBe(false)
})

test("a Plan whose only image links are refused is not a complete export", async () => {
  const { ctx, task, write, out } = await fixture()
  await mkdir(join(repo.root, "elsewhere"), { recursive: true })
  await writeFile(join(repo.root, "elsewhere", "secret.png"), drawing(6))
  await write(
    "01-plan.md",
    "# Plan\n\n![web](https://example.com/a.png)\n\n![up](../elsewhere/secret.png)\n",
  )
  const result = await exportPlan(ctx, task, { out, render: fakeRenderer() })
  expect(result.ok).toBe(false)
  const manifest = await manifestOf(out)
  expect(manifest.complete).toBe(false)
  expect(manifest.assets.map((a) => [a.ref, a.status])).toEqual([
    ["https://example.com/a.png", "unsupported"],
    ["../elsewhere/secret.png", "unsupported"],
  ])
  // Refused, not fetched or copied: the folder holds the Plan and its manifest only.
  expect(await treeOf(out)).toEqual(["01-plan.md", "manifest.json"])
})

test("inline image titles and angle paths retain their text while exact code spans stay literal", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("images/plain.png", drawing(1))
  await write("images/space name.png", drawing(2))
  await write("images/a)b.png", drawing(3))
  await write("images/---Frame---.png", drawing(4))
  const plan = [
    "# Plan",
    "",
    `![Double](images/plain.png "say 'yes' (now)") and ![Single](images/plain.png 'say "yes" (now)').`,
    '![Empty](images/plain.png "")',
    "![Angles](<images/space name.png> \t'Space title'  )",
    "![Parenthesis](<images/a)b.png>)",
    "![Name](images/---Frame---.png)",
    "``literal ` ![inside code](missing.png)`` and `![also code](missing-too.png)`.",
    '![broken](not.png "unterminated ![valid](images/plain.png)',
    "",
  ].join("\n")
  await write("01-plan.md", plan)

  await exportOk(ctx, task, out)

  expect(await exported(out, "01-plan.md")).toBe(
    [
      "# Plan",
      "",
      `![Double](assets/plain.png "say 'yes' (now)") and ![Single](assets/plain.png 'say "yes" (now)').`,
      '![Empty](assets/plain.png "")',
      "![Angles](assets/space-name.png \t'Space title')",
      "![Parenthesis](assets/a-b.png)",
      "![Name](assets/frame.png)",
      "``literal ` ![inside code](missing.png)`` and `![also code](missing-too.png)`.",
      '![broken](not.png "unterminated ![valid](assets/plain.png)',
      "",
    ].join("\n"),
  )
  expect((await manifestOf(out)).assets.map((asset) => asset.ref)).toEqual([
    "images/plain.png",
    "<images/space name.png>",
    "<images/a)b.png>",
    "images/---Frame---.png",
  ])
})

test("long malformed image starts and unmatched backtick runs remain prose without rescanning", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("images/plain.png", drawing(1))
  const malformed = "![unclosed".repeat(1000)
  const ticks = "`".repeat(14_000)
  const plan = `# Plan\n\n${malformed}\n\nLiteral ${ticks} ![visible](images/plain.png)\n`
  await write("01-plan.md", plan)

  await exportOk(ctx, task, out)

  expect(await exported(out, "01-plan.md")).toBe(
    `# Plan\n\n${malformed}\n\nLiteral ${ticks} ![visible](assets/plain.png)\n`,
  )
  expect((await manifestOf(out)).assets).toEqual([
    { ref: "images/plain.png", status: "copied", file: "assets/plain.png" },
  ])
}, 3000)

test("the export writes the Plan alone, and an adopted task also exports its original", async () => {
  const { ctx, task, write, out } = await fixture()
  await write(ORIGINAL_FILE, "# The plan I brought\r\n\r\nUnchanged.\r\n")
  const plan = "---\r\napproved: false\r\n---\r\n# Plan\r\n\r\nSee [the scope](#scope).\r\n"
  await write("01-plan.md", plan)

  await exportOk(ctx, { ...task, origin: "existing-plan" }, out)

  expect(await exported(out, "01-plan.md")).toBe(plan)
  expect(await exported(out, ORIGINAL_FILE)).toBe("# The plan I brought\r\n\r\nUnchanged.\r\n")
  expect((await manifestOf(out)).files.map((f) => f.name)).toEqual(["01-plan.md", ORIGINAL_FILE])
})

test("a Plan written with CRLF line endings keeps them in every line the export writes", async () => {
  const { ctx, task, write, out } = await fixture()
  await write(
    "01-plan.md",
    "# Plan\r\n\r\n```mermaid\r\nflowchart LR\r\n  a --> b\r\n```\r\n\r\nWords.\r\n",
  )
  await exportOk(ctx, task, out)
  const text = await exported(out, "01-plan.md")
  expect(text).toContain("![Diagram 1](assets/diagram-1.png)")
  expect(text.replaceAll("\r\n", "")).not.toContain("\n")
})

test("a folder with anything in it is refused untouched; a new or empty folder, or one inside the task, is handled", async () => {
  const { ctx, task, write, out } = await fixture()
  await write("01-plan.md", "# Plan\n")
  await mkdir(out)
  await writeFile(join(out, "mine.txt"), "keep me")

  const refused = await exportPlan(ctx, task, { out, render: fakeRenderer() })
  expect(refused).toEqual({
    ok: false,
    error: { code: "bad_args", message: "The output folder is not empty; choose a new folder" },
  })
  expect(await treeOf(out)).toEqual(["mine.txt"])
  expect(await exported(out, "mine.txt")).toBe("keep me")

  const file = join(repo.root, "a-file")
  await writeFile(file, "x")
  expect(await exportPlan(ctx, task, { out: file, render: fakeRenderer() })).toMatchObject({
    ok: false,
    error: { code: "open_failed" },
  })
  expect(await exported(file, "")).toBe("x")

  const inside = await exportPlan(ctx, task, {
    out: join(task.dir, "export"),
    render: fakeRenderer(),
  })
  expect(inside).toMatchObject({ ok: false, error: { code: "bad_args" } })
  expect(await readdir(task.dir)).not.toContain("export")

  const empty = join(repo.root, "empty")
  await mkdir(empty)
  expect((await exportOk(ctx, task, empty)).out).toBe(empty)
  expect(await treeOf(empty)).toEqual(["01-plan.md", "manifest.json"])
  expect(await treeOf(join(repo.root, "nested", "new")).catch(() => "absent")).toBe("absent")
  await exportOk(ctx, task, join(repo.root, "nested", "new"))
})

test("the manifest names the approval: current, changed after approval, or not approved", async () => {
  const { ctx, task, write } = await fixture()
  const body = "# Plan\n\nWords.\n"
  await write("01-plan.md", `---\napproved: true\nreview_basis: placeholder\n---\n${body}`)
  const fields = await approvalFields(ctx, task, "01-plan.md")
  await write(
    "01-plan.md",
    `---\napproved: true\nreview_basis: ${fields.review_basis}\n---\n${body}`,
  )
  expect((await exportOk(ctx, task, join(repo.root, "current"))).approval).toBe("approved-current")
  expect((await manifestOf(join(repo.root, "current"))).approval).toBe("approved-current")

  await write(
    "01-plan.md",
    `---\napproved: true\nreview_basis: ${fields.review_basis}\n---\n${body}\nA late edit.\n`,
  )
  expect((await exportOk(ctx, task, join(repo.root, "changed"))).approval).toBe("approved-changed")

  await write("01-plan.md", body)
  expect((await exportOk(ctx, task, join(repo.root, "open"))).approval).toBe("not-approved")
})

test("a task without a Plan, and wrong arguments, are refused", async () => {
  const { ctx, task, out } = await fixture()
  // The Plan file the task started with, gone.
  await rm(join(task.dir, "01-plan.md"), { force: true })
  expect(await exportPlan(ctx, task, { out, render: fakeRenderer() })).toEqual({
    ok: false,
    error: { code: "bad_args", message: "The task has no Plan yet (01-plan.md)." },
  })
  for (const args of [
    ["export"],
    ["export", "--out"],
    ["export", "--out", out, "--force"],
    ["export", out],
  ]) {
    const result = await planCmd(ctx, args)
    expect(result).toMatchObject({ ok: false, error: { code: "bad_args" } })
    expect(result.ok === false && result.error.message).toContain("plan export --out <folder>")
  }
  await expect(readdir(out)).rejects.toThrow()
})

test("the blank check reads PNG pixels, through the row filters", () => {
  expect(pictureProblem(blank())).toBe("the picture is blank: every pixel is one colour")
  expect(pictureProblem(png(5, 4, () => [1, 2, 3, 255], 1))).toBe(
    "the picture is blank: every pixel is one colour",
  )
  expect(pictureProblem(drawing(9))).toBeNull()
  expect(pictureProblem(png(5, 4, (x) => [x * 40, 0, 0, 255], 1))).toBeNull()
  // One different pixel anywhere is content.
  expect(
    pictureProblem(
      png(6, 6, (x, y) => (x === 5 && y === 5 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
    ),
  ).toBeNull()
  expect(pictureProblem(Buffer.from("<html>not a picture</html>"))).toBe("the picture is not a PNG")
  const damaged = blank()
  expect(pictureProblem(damaged.subarray(0, damaged.length - 30))).toBe(
    "the picture is a damaged PNG",
  )
})

test("transparent RGB and white alpha variants do not make a PNG nonblank", () => {
  expect(pictureProblem(png(3, 1, (x) => [x * 80, 255 - x * 60, 30, 0]))).toBe(
    "the picture is blank: every pixel is one colour",
  )
  expect(pictureProblem(png(3, 1, (x) => [255, 255, 255, x * 120]))).toBe(
    "the picture is blank: every pixel is one colour",
  )
  expect(pictureProblem(png(2, 1, (x) => [0, 0, 0, x === 0 ? 0 : 255]))).toBeNull()
})

test("palette indexes and tRNS without a decoder are unsupported, never nonblank proof", () => {
  const duplicateWhitePalette = png(2, 1, (x) => [x, 0, 0, 0], 0, 3, [
    { type: "PLTE", data: Buffer.from([255, 255, 255, 255, 255, 255]) },
  ])
  expect(pictureProblem(duplicateWhitePalette)).toBe(
    "the picture's indexed PNG palette is not supported",
  )
  const transparentGrey = png(2, 1, (x) => [x * 255, 0, 0, 0], 0, 0, [
    { type: "tRNS", data: Buffer.from([0, 0]) },
  ])
  expect(pictureProblem(transparentGrey)).toBe("the picture's tRNS transparency is not supported")
})

test("gray and gray-alpha compare visible colors while opaque gray and RGB remain supported", () => {
  expect(pictureProblem(png(3, 1, (x) => [x * 90, 0, 0, 0], 1, 0))).toBeNull()
  expect(pictureProblem(png(3, 1, (x) => [x * 80, 0, 0, 0], 1, 2))).toBeNull()
  expect(pictureProblem(png(3, 1, (x) => [x * 100, 0, 0, 0], 1, 4))).toBe(
    "the picture is blank: every pixel is one colour",
  )
  expect(pictureProblem(png(3, 1, (x) => [255, x * 120, 0, 0], 1, 4))).toBe(
    "the picture is blank: every pixel is one colour",
  )
  expect(pictureProblem(png(3, 1, (x) => [0, x * 120, 0, 0], 1, 4))).toBeNull()
})

/** A PNG of the given header fields and raw (already filtered) scanline bytes. */
function rawPng(width: number, height: number, depth: number, interlace: number, rows: Buffer) {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([length, type, data, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = depth
  header[9] = 6
  header[12] = interlace
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

test("the decode is bounded by the declared size: an overrun or a short stream is damaged", () => {
  // The runtime honours the bound the check relies on.
  expect(() => inflateSync(deflateSync(Buffer.alloc(4096)), { maxOutputLength: 64 })).toThrow()
  // 1×1 RGBA needs 5 bytes; this stream inflates to 4096 from about a dozen compressed bytes.
  const overrun = rawPng(1, 1, 8, 0, Buffer.alloc(4096))
  expect(overrun.length).toBeLessThan(100)
  expect(pictureProblem(overrun)).toBe("the picture is a damaged PNG")
  // One row too many, and one byte too few, are both refused rather than read past or around.
  expect(pictureProblem(rawPng(2, 2, 8, 0, Buffer.alloc((2 * 4 + 1) * 3)))).toBe(
    "the picture is a damaged PNG",
  )
  expect(pictureProblem(rawPng(2, 2, 8, 0, Buffer.alloc((2 * 4 + 1) * 2 - 1)))).toBe(
    "the picture is a damaged PNG",
  )
  // A filter byte outside 0-4 is damage, not a picture.
  expect(pictureProblem(rawPng(1, 1, 8, 0, Buffer.from([9, 1, 2, 3, 4])))).toBe(
    "the picture is a damaged PNG",
  )
})

test("a layout the check cannot decode is refused with its reason, never passed", () => {
  const rows = Buffer.alloc((2 * 8 + 1) * 2)
  expect(pictureProblem(rawPng(2, 2, 16, 0, rows))).toBe(
    "the picture's PNG layout is not supported (8-bit, non-interlaced only)",
  )
  expect(pictureProblem(rawPng(2, 2, 8, 1, Buffer.alloc(18)))).toBe(
    "the picture's PNG layout is not supported (8-bit, non-interlaced only)",
  )
  // A header declaring more than the check decodes is refused before anything is inflated.
  expect(pictureProblem(rawPng(20000, 20000, 8, 0, Buffer.alloc(1)))).toBe(
    "the picture is too large to check",
  )
})

test("the Mermaid bundle becomes a classic script only when it ends the way the App's does", () => {
  expect(classicMermaid("var a=1;\nexport{x3i as default};\n  ")).toBe(
    '(()=>{"use strict";var a=1;\n\nglobalThis.__qlMermaid=x3i;})();',
  )
  expect(classicMermaid("var a='</script>';export{q as default}")).toBe(
    "(()=>{\"use strict\";var a='<\\/script>';\nglobalThis.__qlMermaid=q;})();",
  )
  expect(classicMermaid("var a=1;export{a};")).toBeNull()
})
