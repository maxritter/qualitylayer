import { afterEach, expect, test } from "bun:test"
import { symlink } from "node:fs/promises"
import { join } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { verifyLogPath } from "../../src/core/docs/build-log.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import {
  acceptanceMarkdown,
  reviewSections,
  screensMarkdown,
} from "../../src/core/pages/sections/review.ts"
import { pageState } from "../../src/core/pages/state.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { capturePlanAssets } from "../../src/core/plan-assets.ts"
import { stepsProven } from "../../src/core/proof-words.ts"
import {
  acceptanceAsRun,
  checkedScreenPng,
  citedEvidence,
  evidenceByRun,
  recordEvidence,
  recordScreen,
  reviewScreens,
  type ScreenInput,
  screenComparison,
  screenPairs,
  screenRows,
  screenSurfaces,
} from "../../src/core/review/screens.ts"
import { readWalkthrough } from "../../src/core/review/walkthrough.ts"
import { pullRequestBody } from "../../src/core/ship/pr-body.ts"
import { createTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { cachingGit } from "../../src/server/git-cache.ts"
import { cardsPath } from "../helpers/cardFiles.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import type { TmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

test("screen comparisons retain exact surface, width and theme identities", () => {
  const report = [
    "- settings: Generic earlier observation.",
    "- settings · 1440px light: Light layout matches; no clipping.",
    "- **settings** · 1024 px · dark: Dark layout has a regression.",
    "- settings-extra · 1440px light: A different surface.",
  ].join("\n")
  expect(screenComparison(report, "settings", 1440, "light")).toBe(
    "Light layout matches; no clipping.",
  )
  expect(screenComparison(report, "settings", 1024, "dark")).toBe("Dark layout has a regression.")
  expect(screenComparison(report, "settings", 1440, "dark")).toBe("Generic earlier observation.")
  expect(screenComparison(report, "setting", 1440, "light")).toBeUndefined()
  expect(
    screenComparison("- settings · 1440px light: Good.", "settings", 1024, "light"),
  ).toBeUndefined()
})

test("screen comparison matches the recorded height before a legacy width-only verdict", () => {
  const report =
    "- settings · 1024px light: Old width-only note.\n- settings · 1024 × 720 px light: Compact checked.\n- settings · 1024 × 900 px light: Taller checked."
  expect(screenComparison(report, "settings", 1024, "light", 720)).toBe("Compact checked.")
  expect(screenComparison(report, "settings", 1024, "light", 900)).toBe("Taller checked.")
  expect(screenComparison(report, "settings", 1024, "light")).toBe("Old width-only note.")
})

test("Review retains each screen's viewport height and refresh reasons", async () => {
  const f = await fixture()
  await recordScreen(f.ctx, f.task, { ...f.input, width: 1024, height: 720 }, png())
  await recordScreen(f.ctx, f.task, { ...f.input, width: 1024, height: 900 }, png(1))
  const pairs = await screenPairs(f.ctx, f.task)
  expect(pairs.map((pair) => pair.height)).toEqual([720, 900])
  await f.ctx.fs.writeFile(
    f.planPath,
    (await f.ctx.fs.readFile(f.planPath)).replace("Settings</div>", "Changed settings</div>"),
  )
  const view = await readWalkthrough(f.ctx, f.task, {
    sources: await pageState(f.ctx, f.task),
    byTask: null,
  })
  const text = `# Review\n\n## Screens\n\n${screensMarkdown(view)}`
  expect(text).toContain("- **settings** · 1024 × 720 px · light")
  expect(text).toContain("- **settings** · 1024 × 900 px · light")
  expect(text.match(/artifact content changed/g)).toHaveLength(2)
})

function png(pixel = 0, textBytes = 0, filter = 0): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([length, type, data, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([filter, pixel, 0, 0, 255]))),
    ...(textBytes
      ? [chunk("tEXt", Buffer.concat([Buffer.from("pad\0"), Buffer.alloc(textBytes, 65)]))]
      : []),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

/** The context the command line runs a command in (main.ts): answers about commits and refs are kept as long as HEAD, the refs and the index stand. */
function commandCtx(of: TmpRepo): Ctx {
  const bare = realCtx({ env: of.env, cwd: of.repo })
  return { ...bare, git: cachingGit(bare, { trees: false }) }
}

/** What a built fixture keeps beyond its folder: the task and the capture every test starts from. */
type Built = { task: Task; input: ScreenInput; planPath: string }
const built = new Map<boolean, Built>()

/** The task with its planned screen, built once per kind and restored for every test that asks. */
async function fixture(withBase = true) {
  repo = await cachedRepo(`screens:${withBase}`, async (fresh) => {
    const ctx = commandCtx(fresh)
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(ctx, ref.data, "Screens", { type: "feature" })
    if (withBase)
      await patchReadme(ctx, task, { base: (await fresh.git(["rev-parse", "HEAD"])).trim() })
    const planPath = join(task.dir, folderDoc("plan"))
    // The Plan's frontmatter is the task's identity (layout three); the fixture writes its words.
    await ctx.fs.writeFile(
      planPath,
      replaceBody(
        await ctx.fs.readFile(planPath),
        '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n',
      ),
    )
    const surface = (await screenSurfaces(ctx, task))[0]
    if (!surface) throw new Error("Fixture has no settings surface")
    const input: ScreenInput = {
      run: "r1",
      mode: "scripted",
      key: "settings",
      url: "http://127.0.0.1:1234/settings",
      width: 1440,
      theme: "light",
      outcome: "captured",
      artifactDigest: surface.artifactDigest,
      buildRevision: withBase ? await buildRevision(ctx, task) : "previously-recorded-build",
    }
    built.set(withBase, { task, input, planPath })
  })
  const { task, input, planPath } = built.get(withBase) as Built
  return { ctx: commandCtx(repo), task, input: { ...input }, planPath }
}

/** The Plan's words under the task's own frontmatter. */
async function writePlan(f: Awaited<ReturnType<typeof fixture>>, body: string) {
  await f.ctx.fs.writeFile(f.planPath, replaceBody(await f.ctx.fs.readFile(f.planPath), body))
}

test("Review reads pair-specific comparisons from the independent review's record in Verify", async () => {
  const f = await fixture()
  await recordScreen(f.ctx, f.task, f.input, png())
  await recordScreen(f.ctx, f.task, { ...f.input, theme: "dark" }, png(1))
  await f.ctx.fs.writeFile(
    verifyLogPath(f.task),
    "# Verify\n\n## Verification\n\n### Iteration 1\n\n**Screens compared:**\n- settings · 1440px light: Current light control order matches.\n- settings · 1440px dark: Current dark focus is visible.\n",
  )
  expect(await reviewScreens(f.ctx, f.task)).toMatchObject([
    {
      key: "settings",
      width: 1440,
      theme: "light",
      verdict: "Current light control order matches.",
    },
    { key: "settings", width: 1440, theme: "dark", verdict: "Current dark focus is visible." },
  ])
})

test("the Verify description retains screen outcomes without exporting pictures", async () => {
  const f = await fixture()
  await recordScreen(f.ctx, f.task, { ...f.input, outcome: "unavailable: needs a login" })
  await f.ctx.fs.writeFile(
    verifyLogPath(f.task),
    "# Verify\n\n## Verification\n\n### Iteration 1\n\n- settings: Field order matches; the login prevented a visual comparison.\n",
  )
  const state = await pageState(f.ctx, f.task)
  const view = await readWalkthrough(f.ctx, f.task, { sources: state, byTask: null })
  expect(view.screens).toMatchObject([
    {
      key: "settings",
      width: 1440,
      theme: "light",
      outcome: "unavailable: needs a login",
      stale: false,
      verdict: "Field order matches; the login prevented a visual comparison.",
    },
  ])
  const markdown = reviewSections.screens?.(
    { ...state, walkthrough: view },
    { name: "screens", args: [] },
  )
  expect(markdown).toContain("settings")
  expect(markdown).toContain("unavailable: needs a login")
  const review = `# Review\n\n## Screens\n\n${markdown}\n`
  expect(pullRequestBody(review)).not.toMatch(/!\[|data:image|evidence\//)
})

test("an uncaptured surface remains readable before the build has a base", async () => {
  const f = await fixture(false)
  expect(await screenPairs(f.ctx, f.task)).toMatchObject([
    { key: "settings", outcome: "not captured", stale: false },
  ])
  expect(await reviewScreens(f.ctx, f.task)).toMatchObject([
    { key: "settings", outcome: "not captured", stale: false },
  ])
})

test("an unavailable capture stays readable but cannot claim freshness without a build base", async () => {
  const f = await fixture(false)
  await recordScreen(f.ctx, f.task, { ...f.input, outcome: "unavailable: needs a login" })
  expect(await reviewScreens(f.ctx, f.task)).toMatchObject([
    { key: "settings", outcome: "unavailable: needs a login", stale: true, file: null },
  ])
})

test("a captured comparison with missing build provenance stays visible and stale", async () => {
  const f = await fixture(false)
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  const state = await pageState(f.ctx, f.task)
  const view = await readWalkthrough(f.ctx, f.task, { sources: state, byTask: null })
  expect(view.screens).toMatchObject([
    { key: "settings", outcome: "captured", stale: true, file: row.file },
  ])
  await expect(buildRevision(f.ctx, f.task)).rejects.toThrow("No recorded build base")
})

test("a missing capture is removed from the manifest, not only hidden by its reader", async () => {
  const f = await fixture()
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  await f.ctx.fs.remove(join(f.task.dir, row.file ?? ""))
  expect(await screenRows(f.ctx, f.task)).toEqual([])
  expect(JSON.parse(await f.ctx.fs.readFile(join(f.task.dir, "records", "screens.json")))).toEqual(
    [],
  )
})

test("a replacement within a run retires the previous picture; another run's picture stays", async () => {
  const f = await fixture()
  const first = await recordScreen(f.ctx, f.task, f.input, png())
  const replacement = await recordScreen(f.ctx, f.task, f.input, png(255))
  expect(replacement.file).not.toBe(first.file)
  expect(await f.ctx.fs.exists(join(f.task.dir, first.file ?? ""))).toBe(false)
  await recordScreen(f.ctx, f.task, { ...f.input, outcome: "skipped: no browser" })
  expect(await f.ctx.fs.exists(join(f.task.dir, replacement.file ?? ""))).toBe(false)
  expect(await f.ctx.fs.readdir(join(f.task.dir, "evidence"))).toHaveLength(0)
})

test("a second run's capture keeps the first run's pictures", async () => {
  const f = await fixture()
  const one = await recordScreen(f.ctx, f.task, f.input, png())
  const two = await recordScreen(f.ctx, f.task, { ...f.input, run: "r2" }, png())
  expect(one.file).not.toBe(two.file)
  for (const row of [one, two])
    expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
  expect((await screenRows(f.ctx, f.task)).map((row) => row.run)).toEqual(["r1", "r2"])
  // The Review and Verify pairs read the last capture of the screen, whichever run took it.
  expect((await screenPairs(f.ctx, f.task)).map((pair) => pair.file)).toEqual([two.file])
})

async function passRun(f: Awaited<ReturnType<typeof fixture>>, run: string, at = 1) {
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "verdicts"))
  await f.ctx.fs.append(
    join(f.task.runtimeDir, "verdicts", "judge-1.jsonl"),
    `${JSON.stringify({ at, item: "scenario:1", verdict: "pass", text: "ok", run, mode: "scripted" })}\n`,
  )
}

/** The judge passed these acceptance steps on what the run recorded. */
async function passSteps(
  f: Awaited<ReturnType<typeof fixture>>,
  run: string,
  steps = ["A1", "A2", "A3"],
  { at = 1, mode = "scripted" } = {},
) {
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "verdicts"))
  const line = (step: string) =>
    `${JSON.stringify({ at, item: `acceptance:${step}`, verdict: "pass", text: "ok", run, mode })}\n`
  await f.ctx.fs.append(
    join(f.task.runtimeDir, "verdicts", "judge-1.jsonl"),
    steps.map(line).join(""),
  )
}

test("a fifth run evicts the oldest run that did not pass; the passed run stays", async () => {
  const f = await fixture()
  const files: string[] = []
  for (const [index, run] of ["r1", "r2", "r3", "r4"].entries()) {
    const row = await recordScreen(f.ctx, f.task, { ...f.input, run }, png(index))
    files.push(row.file ?? "")
    if (run === "r1") await passRun(f, "r1")
  }
  // r1 passed and r2..r4 are the latest three: all four stay.
  expect((await screenRows(f.ctx, f.task)).map((row) => row.run)).toEqual(["r1", "r2", "r3", "r4"])
  const fifth = await recordScreen(f.ctx, f.task, { ...f.input, run: "r5" }, png(9))
  expect((await screenRows(f.ctx, f.task)).map((row) => row.run)).toEqual(["r1", "r3", "r4", "r5"])
  expect(await f.ctx.fs.exists(join(f.task.dir, files[1] ?? ""))).toBe(false)
  for (const file of [files[0], files[2], files[3], fifth.file])
    expect(await f.ctx.fs.exists(join(f.task.dir, file ?? ""))).toBe(true)
})

test("with no passed run only the latest three runs are kept", async () => {
  const f = await fixture()
  for (const [index, run] of ["r1", "r2", "r3", "r4"].entries())
    await recordScreen(f.ctx, f.task, { ...f.input, run }, png(index))
  expect((await screenRows(f.ctx, f.task)).map((row) => row.run)).toEqual(["r2", "r3", "r4"])
  expect(await f.ctx.fs.readdir(join(f.task.dir, "evidence"))).toHaveLength(3)
})

test("a record for a run that is no longer kept, or one that changes a run's mode, is refused", async () => {
  const f = await fixture()
  for (const [index, run] of ["r1", "r2", "r3", "r4"].entries()) {
    await recordScreen(f.ctx, f.task, { ...f.input, run }, png(index))
    if (run === "r1") await passRun(f, "r1")
  }
  // A later run passes: r1 keeps its place until the next write, but takes no new records.
  await passRun(f, "r4", 2)
  const manifest = join(f.task.dir, "records", "screens.json")
  const before = await f.ctx.fs.readFile(manifest)
  await expect(recordScreen(f.ctx, f.task, { ...f.input, run: "r1" }, png(50))).rejects.toThrow(
    "older than",
  )
  await expect(
    recordScreen(f.ctx, f.task, { ...f.input, run: "r4", mode: "real-session" }, png(51)),
  ).rejects.toThrow("recorded as scripted")
  expect(await f.ctx.fs.readFile(manifest)).toBe(before)
})

const evidenceFixture = (
  kind: "picture" | "output",
  run = "r1",
  step: string | undefined = "A1",
) => ({
  run,
  ...(step === undefined ? {} : { step }),
  mode: "real-session" as const,
  kind,
  buildRevision: "build-1",
})

test("an added picture and an added output round-trip, grouped by run with the latest run first", async () => {
  const f = await fixture()
  const picture = await recordEvidence(f.ctx, f.task, evidenceFixture("picture"), png())
  const output = await recordEvidence(
    f.ctx,
    f.task,
    evidenceFixture("output", "r1", "A2"),
    new TextEncoder().encode("12 pass\n0 fail\n"),
  )
  const later = await recordEvidence(
    f.ctx,
    f.task,
    evidenceFixture("output", "r2", undefined),
    new TextEncoder().encode("ok\n"),
  )
  expect(picture.file).toMatch(/^evidence\/screen-[a-f0-9]{24}\.png$/)
  expect(output.file).toMatch(/^records\/output-[a-f0-9]{24}\.txt$/)
  expect(await f.ctx.fs.readFile(join(f.task.dir, output.file))).toBe("12 pass\n0 fail\n")
  await passRun(f, "r1")
  const runs = await evidenceByRun(f.ctx, f.task)
  expect(runs.map((run) => [run.run, run.mode, run.passed])).toEqual([
    ["r2", "real-session", false],
    ["r1", "real-session", true],
  ])
  expect(runs[1]?.records.map((row) => [row.kind, row.step])).toEqual([
    ["picture", "A1"],
    ["output", "A2"],
  ])
  expect(runs[0]?.records).toEqual([later])
  expect(await screenRows(f.ctx, f.task)).toEqual([picture, output, later])
})

test("an output must be whole text, and a picture a real PNG", async () => {
  const f = await fixture()
  const out = (bytes: Uint8Array) => recordEvidence(f.ctx, f.task, evidenceFixture("output"), bytes)
  await expect(out(new Uint8Array())).rejects.toThrow("text from 1 byte")
  await expect(out(new Uint8Array([0x61, 0, 0x62]))).rejects.toThrow("not a binary")
  await expect(out(new Uint8Array([0xff, 0xfe, 0xfd]))).rejects.toThrow()
  await expect(
    recordEvidence(
      f.ctx,
      f.task,
      evidenceFixture("picture"),
      new TextEncoder().encode("not a png"),
    ),
  ).rejects.toThrow()
  expect(await screenRows(f.ctx, f.task)).toEqual([])
})

test("a removed output stops counting as evidence", async () => {
  const f = await fixture()
  const output = await recordEvidence(
    f.ctx,
    f.task,
    evidenceFixture("output"),
    new TextEncoder().encode("ok\n"),
  )
  await f.ctx.fs.remove(join(f.task.dir, output.file))
  expect(await screenRows(f.ctx, f.task)).toEqual([])
})

test("records without a run, kind or mode are refused, not migrated or deleted", async () => {
  const f = await fixture()
  const kept = await recordScreen(f.ctx, f.task, f.input, png())
  const manifest = join(f.task.dir, "records", "screens.json")
  for (const missing of ["run", "mode", "kind"] as const) {
    const { [missing]: _gone, ...old } = kept
    await f.ctx.fs.writeFile(manifest, `${JSON.stringify([kept, old])}\n`)
    const before = await f.ctx.fs.readFile(manifest)
    expect(await screenRows(f.ctx, f.task)).toEqual([kept])
    expect(await f.ctx.fs.readFile(manifest)).toBe(before)
    expect(await f.ctx.fs.exists(join(f.task.dir, kept.file ?? ""))).toBe(true)
    await expect(recordScreen(f.ctx, f.task, { ...f.input, run: "r2" }, png(3))).rejects.toThrow(
      "refused, not migrated",
    )
    expect(await f.ctx.fs.readFile(manifest)).toBe(before)
  }
})

test("a task holds at most the records its bound allows, and says so", async () => {
  const f = await fixture()
  const row = {
    run: "r1",
    mode: "scripted",
    kind: "picture",
    url: "http://127.0.0.1:1/",
    file: null,
    width: 1440,
    theme: "light",
    outcome: "unavailable: seeded",
    artifactDigest: "d",
    shotDigest: null,
    buildRevision: "b",
    at: 1,
  }
  const manifest = join(f.task.dir, "records", "screens.json")
  await f.ctx.fs.mkdir(join(f.task.dir, "records"))
  await f.ctx.fs.writeFile(
    manifest,
    `${JSON.stringify(Array.from({ length: 400 }, (_, i) => ({ ...row, key: `screen-${i}` })))}\n`,
  )
  const before = await f.ctx.fs.readFile(manifest)
  await expect(recordScreen(f.ctx, f.task, { ...f.input, key: "extra" }, png())).rejects.toThrow(
    "400 evidence records",
  )
  expect(await f.ctx.fs.readFile(manifest)).toBe(before)
})

test("recapture preserves cited historical PNGs without making them current", async () => {
  const f = await fixture()
  const history: { file: string; bytes: Uint8Array }[] = []
  for (const [index, document] of [
    "02-implement.md",
    "reviews/polish.md",
    "records/previous/check.md",
    "evidence/polish.md",
  ].entries()) {
    const row = await recordScreen(f.ctx, f.task, f.input, png(index + 10))
    if (!row.file || !f.ctx.fs.readBytes) throw new Error("No captured fixture PNG")
    history.push({ file: row.file, bytes: await f.ctx.fs.readBytes(join(f.task.dir, row.file)) })
    const target = join(f.task.dir, document)
    await f.ctx.fs.mkdir(join(target, ".."))
    await f.ctx.fs.writeFile(
      target,
      document === "reviews/polish.md"
        ? `![Earlier failure](../${row.file})\n`
        : `Earlier failure: \`${row.file}\`\n`,
    )
  }
  const current = await recordScreen(f.ctx, f.task, f.input, png(255))
  expect(await screenRows(f.ctx, f.task)).toEqual([current])
  expect((await screenPairs(f.ctx, f.task)).map((pair) => pair.file)).toEqual([current.file])
  for (const old of history) {
    expect(await f.ctx.fs.exists(join(f.task.dir, old.file))).toBe(true)
    expect(await f.ctx.fs.readBytes?.(join(f.task.dir, old.file))).toEqual(old.bytes)
  }
})

test("references that fill the retention bound never stop a capture: nothing is pruned", async () => {
  const f = await fixture()
  const current = await recordScreen(f.ctx, f.task, f.input, png())
  const names = Array.from(
    { length: 400 },
    (_, i) => `evidence/screen-${i.toString(16).padStart(24, "0")}.png`,
  )
  for (const name of names) await f.ctx.fs.writeFile(join(f.task.dir, name), "x")
  const references = join(f.task.dir, "03-verify.md")
  await f.ctx.fs.writeFile(references, names.map((name) => `- \`${name}\``).join("\n"))
  const wider = await recordScreen(f.ctx, f.task, { ...f.input, width: 1024 }, png(255))
  // The new record is made, and no file is deleted for want of knowing what is cited.
  expect((await screenRows(f.ctx, f.task)).map((row) => row.file)).toEqual([
    current.file,
    wider.file,
  ])
  expect(await f.ctx.fs.readdir(join(f.task.dir, "evidence"))).toHaveLength(402)
  // Once the references fit again, the next capture prunes what nothing cites.
  await f.ctx.fs.writeFile(references, "# Verification\n")
  await recordScreen(f.ctx, f.task, { ...f.input, width: 800 }, png(7))
  expect(await f.ctx.fs.readdir(join(f.task.dir, "evidence"))).toHaveLength(3)
  expect(await f.ctx.fs.exists(join(f.task.dir, current.file ?? ""))).toBe(true)
})

test("read repair retains cited history while removing a dangling current row", async () => {
  const f = await fixture()
  const historical = await recordScreen(f.ctx, f.task, f.input, png())
  await f.ctx.fs.writeFile(join(f.task.dir, "02-implement.md"), `Earlier: \`${historical.file}\``)
  const current = await recordScreen(f.ctx, f.task, f.input, png(255))
  await f.ctx.fs.remove(join(f.task.dir, current.file ?? ""))
  expect(await screenRows(f.ctx, f.task)).toEqual([])
  expect(await f.ctx.fs.exists(join(f.task.dir, historical.file ?? ""))).toBe(true)
  expect((await screenPairs(f.ctx, f.task))[0]?.outcome).toBe("not captured")
})

test("a link or an oversized reference where a note belongs never stops a capture: nothing is pruned", async () => {
  const f = await fixture()
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  const report = join(f.task.dir, "reviews", "polish.md")
  await f.ctx.fs.mkdir(join(f.task.dir, "reviews"))
  const outside = join(repo.root, "outside.md")
  await f.ctx.fs.writeFile(outside, "Private fixture text, not a task reference")
  await symlink(outside, report)
  const again = await recordScreen(f.ctx, f.task, f.input, png(255))
  expect(again.file).not.toBe(row.file)
  // The replaced picture stays: the inventory was unsafe, so it authorized no deletion.
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
  await f.ctx.fs.remove(report)
  await f.ctx.fs.writeFile(report, "x".repeat(2 * 1024 * 1024 + 1))
  const last = await recordScreen(f.ctx, f.task, f.input, png(3))
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
  expect(await f.ctx.fs.exists(join(f.task.dir, again.file ?? ""))).toBe(true)
  expect((await screenRows(f.ctx, f.task)).map((r) => r.file)).toEqual([last.file])
  expect(await f.ctx.fs.readFile(outside)).toBe("Private fixture text, not a task reference")
})

test("an unreadable reference document never stops capture or read repair: nothing is pruned", async () => {
  const f = await fixture()
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  const report = join(f.task.dir, "02-implement.md")
  await f.ctx.fs.writeFile(report, `Historical evidence: \`${row.file}\``)
  const safe = f.ctx.fs.forPublication?.(f.task.repoRoot, f.task.dir)
  if (!safe) throw new Error("Missing safe fixture filesystem")
  const ctx = {
    ...f.ctx,
    fs: {
      ...f.ctx.fs,
      forPublication: () => ({
        ...safe,
        readFile: (path: string) =>
          path === report
            ? Promise.reject(new Error("Unreadable reference document"))
            : safe.readFile(path),
      }),
    },
  }
  const next = await recordScreen(ctx, f.task, f.input, png(255))
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
  // A dangling row is still repaired on read; the cited file is not deleted.
  await f.ctx.fs.remove(join(f.task.dir, next.file ?? ""))
  expect(await screenRows(ctx, f.task)).toEqual([])
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
})

test("a Verify record that keeps changing while it is read is read once more and never fails a capture", async () => {
  const f = await fixture()
  const first = await recordScreen(f.ctx, f.task, f.input, png())
  const record = join(f.task.dir, "agents", "03-verify.md")
  await f.ctx.fs.mkdir(join(f.task.dir, "agents"))
  await f.ctx.fs.writeFile(record, `Earlier: \`${first.file}\``)
  const safe = f.ctx.fs.forPublication?.(f.task.repoRoot, f.task.dir)
  if (!safe) throw new Error("Missing safe fixture filesystem")
  const grow = (changes: number) => {
    let reads = 0
    return {
      ...f.ctx,
      fs: {
        ...f.ctx.fs,
        forPublication: () => ({
          ...safe,
          // The judge appends a line while the file is read, `changes` times.
          readFile: async (path: string) => {
            const text = await safe.readFile(path)
            if (path === record && reads++ < changes)
              await f.ctx.fs.writeFile(record, `${text}\nmore ${reads}`)
            return text
          },
        }),
      },
    }
  }
  // Changed once: the second read is stable, the citation is seen, the picture is kept.
  await recordScreen(grow(1), f.task, f.input, png(255))
  expect(await f.ctx.fs.exists(join(f.task.dir, first.file ?? ""))).toBe(true)
  // Changed on every read: the capture still succeeds, and nothing is pruned.
  await recordScreen(grow(99), f.task, f.input, png(9))
  expect(await f.ctx.fs.exists(join(f.task.dir, first.file ?? ""))).toBe(true)
})

test("a path that ends a sentence is still a citation", async () => {
  const f = await fixture()
  const first = await recordScreen(f.ctx, f.task, f.input, png())
  await f.ctx.fs.mkdir(join(f.task.dir, "agents"))
  for (const [index, ending] of [".", ",", ")", ";", ".\n"].entries()) {
    await f.ctx.fs.writeFile(
      join(f.task.dir, "agents", "03-verify.md"),
      `It was shown in ${first.file}${ending} and nothing else.`,
    )
    await recordScreen(f.ctx, f.task, f.input, png(20 + index))
    expect(
      await f.ctx.fs.exists(join(f.task.dir, first.file ?? "")),
      `ending ${JSON.stringify(ending)}`,
    ).toBe(true)
  }
})

test("too many reference documents or too deep a folder never stop a capture: nothing is pruned", async () => {
  const f = await fixture()
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  const reviews = join(f.task.dir, "reviews")
  await f.ctx.fs.mkdir(reviews)
  for (let i = 0; i < 60; i++) await f.ctx.fs.writeFile(join(reviews, `${i}.md`), "# Review\n")
  await recordScreen(f.ctx, f.task, f.input, png(255))
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
  await f.ctx.fs.remove(reviews)
  await f.ctx.fs.mkdir(join(f.task.dir, "records", "a", "b", "c", "d", "e"))
  await recordScreen(f.ctx, f.task, f.input, png(3))
  expect(await f.ctx.fs.exists(join(f.task.dir, row.file ?? ""))).toBe(true)
})

test("external URLs and paths outside the task cannot pin a local orphan or touch outside files", async () => {
  const f = await fixture()
  const old = await recordScreen(f.ctx, f.task, f.input, png())
  if (!old.file) throw new Error("Missing old capture")
  const outside = join(repo.root, "outside-proof.md")
  await f.ctx.fs.writeFile(outside, "Unrelated owned fixture proof")
  await f.ctx.fs.writeFile(
    join(f.task.dir, "02-implement.md"),
    `[External](https://example.invalid/${old.file})\n[Outside](../../${old.file})\n`,
  )
  const current = await recordScreen(f.ctx, f.task, f.input, png(255))
  expect(await f.ctx.fs.exists(join(f.task.dir, old.file))).toBe(false)
  expect(await screenRows(f.ctx, f.task)).toEqual([current])
  expect(await f.ctx.fs.readFile(outside)).toBe("Unrelated owned fixture proof")
})

test("decode failures and oversized PNGs cannot replace a valid capture", async () => {
  const f = await fixture()
  const row = await recordScreen(f.ctx, f.task, f.input, png())
  const broken = png()
  broken[broken.length - 1] = 0
  for (const bytes of [broken, Buffer.from("not png")])
    await expect(recordScreen(f.ctx, f.task, f.input, bytes)).rejects.toThrow()
  await expect(recordScreen(f.ctx, f.task, f.input, png(0, 2 * 1024 * 1024))).rejects.toThrow(
    "2 MB",
  )
  await expect(recordScreen(f.ctx, f.task, f.input, png(0, 0, 255))).rejects.toThrow("filter")
  expect(await screenRows(f.ctx, f.task)).toEqual([row])
  expect(() => checkedScreenPng(png().subarray(0, 40))).toThrow()
})

test("a dirty planned source and a changed artifact mark captures stale with HEAD unchanged", async () => {
  const f = await fixture()
  await f.ctx.fs.writeFile(join(repo.repo, "src.ts"), "before\n")
  await repo.git(["add", "src.ts"])
  await repo.git(["commit", "-m", "Fixture source"])
  await f.ctx.fs.writeFile(
    cardsPath(f.task.dir),
    "# Build\n\n## Task cards\n\n### Slice 1: Source\n\n- [ ] T1 source\n\n**Validation:** automated: `bun test` · manual: none\n\n#### T1\n- **Objective:** Change the source.\n- **Files:** `src.ts`\n- **Trivial:** a one-line change.\n- **Done when:**\n  - the source changes\n  - verify: `bun test`\n",
  )
  const revision = await buildRevision(f.ctx, f.task)
  await recordScreen(f.ctx, f.task, { ...f.input, buildRevision: revision }, png())
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(false)
  const head = await repo.git(["rev-parse", "HEAD"])
  await f.ctx.fs.writeFile(join(repo.repo, "src.ts"), "after\n")
  expect(await repo.git(["rev-parse", "HEAD"])).toBe(head)
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(true)
  await recordScreen(
    f.ctx,
    f.task,
    { ...f.input, buildRevision: await buildRevision(f.ctx, f.task) },
    png(),
  )
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(false)
  await f.ctx.fs.writeFile(
    f.planPath,
    (await f.ctx.fs.readFile(f.planPath)).replace("Settings</div>", "Changed settings</div>"),
  )
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(true)
})

test("a folder artifact keeps its actual page key and pairs independently from a named fence", async () => {
  const f = await fixture()
  await f.ctx.fs.mkdir(join(f.task.dir, "artifacts", "review-demo"))
  await f.ctx.fs.writeFile(
    join(f.task.dir, "artifacts", "review-demo", "index.html"),
    '<meta name="viewport" content="width=390"><h1>Review</h1>',
  )
  await f.ctx.fs.writeFile(
    f.planPath,
    `${await f.ctx.fs.readFile(f.planPath)}\n\n\`\`\`artifact\nartifacts/review-demo/index.html\n\`\`\`\n`,
  )
  expect(
    (await screenSurfaces(f.ctx, f.task)).map((surface) => [surface.key, surface.width]),
  ).toEqual([
    ["settings", 840],
    ["review-demo/index.html", 390],
  ])
})

test("a folder artifact's stylesheet participates in its capture freshness", async () => {
  const f = await fixture()
  const folder = join(f.task.dir, "artifacts", "styled-page")
  await f.ctx.fs.mkdir(folder)
  await f.ctx.fs.writeFile(
    join(folder, "index.html"),
    '<html><head><link rel="stylesheet" href="screen.css"></head><body><h1>Settings</h1></body></html>',
  )
  await f.ctx.fs.writeFile(join(folder, "screen.css"), "h1{color:red}")
  await writePlan(
    f,
    "# Plan\n\n## Interface\n\n```artifact\nartifacts/styled-page/index.html\n```\n",
  )
  const surface = (await screenSurfaces(f.ctx, f.task))[0]
  if (!surface) throw new Error("No folder surface")
  await recordScreen(
    f.ctx,
    f.task,
    { ...f.input, key: surface.key, artifactDigest: surface.artifactDigest },
    png(),
  )
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(false)
  await f.ctx.fs.writeFile(join(folder, "screen.css"), "h1{color:blue}")
  expect((await screenPairs(f.ctx, f.task))[0]?.stale).toBe(true)
  expect((await screenSurfaces(f.ctx, f.task))[0]?.artifact?.source).toContain("color:blue")
})

test("a Plan artifact's approved picture is paired with the last capture of the built screen, whichever run took it", async () => {
  const f = await fixture()
  await f.ctx.fs.mkdir(join(f.task.dir, "artifacts"))
  await f.ctx.fs.writeFile(
    join(f.task.dir, "artifacts", "checkout.html"),
    '<!doctype html><title>Checkout</title><meta name="viewport" content="width=900"><p>Pay</p>',
  )
  await writePlan(
    f,
    '# Plan\n\n## Interface\n\n<!-- ql:artifact checkout -->\n<!-- /ql:artifact -->\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n',
  )
  // Before the Plan was approved its artifact was drawn: that picture is the one the person saw.
  const [asset] = await capturePlanAssets(f.ctx, f.task, async (jobs) =>
    jobs.map(() => gradient(7)),
  )
  expect(asset).toMatchObject({ ref: "checkout", status: "captured" })
  const surface = (await screenSurfaces(f.ctx, f.task)).find((s) => s.key === "checkout")
  if (!surface) throw new Error("no checkout surface")
  const capture = (run: string, pixel: number) =>
    recordScreen(
      f.ctx,
      f.task,
      { ...f.input, run, key: "checkout", artifactDigest: surface.artifactDigest, width: 900 },
      png(pixel),
    )
  await capture("r1", 1)
  const last = await capture("r2", 2)
  const pairs = await screenPairs(f.ctx, f.task)
  const checkout = pairs.find((pair) => pair.key === "checkout")
  expect(checkout).toMatchObject({ approved: asset?.file, file: last.file })
  // A wireframe has no approved picture of its own: the pair is built-only.
  expect(pairs.find((pair) => pair.key === "settings")).toMatchObject({
    approved: null,
    outcome: "not captured",
  })
  // Review carries both pictures, and its text names the approved one beside the built outcome.
  const screens = await reviewScreens(f.ctx, f.task)
  expect(screens.find((s) => s.key === "checkout")).toMatchObject({
    approved: asset?.file,
    file: last.file,
    run: "r2",
  })
  const state = await pageState(f.ctx, f.task)
  const view = await readWalkthrough(f.ctx, f.task, { sources: state, byTask: null })
  const text = screensMarkdown(view)
  expect(text).toContain(`  - Designed: \`${asset?.file}\``)
})

/** A picture that shows something: the Plan's captures refuse a blank one. */
function gradient(seed: number): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const checksum = Buffer.alloc(4)
    checksum.writeUInt32BE(crc32(Buffer.concat([type, data])))
    return Buffer.concat([length, type, data, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(4, 0)
  header.writeUInt32BE(4, 4)
  header[8] = 8
  header[9] = 6
  const rows: number[] = []
  for (let y = 0; y < 4; y++) {
    rows.push(0)
    for (let x = 0; x < 4; x++) rows.push(x * 60, y * 60, seed & 255, 255)
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const ACCEPTANCE_PLAN = `# Plan

## Interface

\`\`\`wireframe
name: settings
surface: desktop

<div class="screen">Settings</div>
\`\`\`

## Done means

Runs as: a real agent session

### 1. The planner waits

The Plan is ready and the terminal planner waits for its approval.

| Step | Action | Expected |
|---|---|---|
| A1 | Finish the Plan in the terminal | the planner waits for its approval |

### 2. Build here

Pick Build in Claude Code and the session's next step is the build.

| Step | Action | Expected |
|---|---|---|
| A2 | Pick Build in Claude Code | the session's next step is the build |

### 3. Plain approve

The terminal offers the three ways to build.

| Step | Action | Expected |
|---|---|---|
| A3 | Approve in the terminal | it offers the three ways to build |
`

test("the acceptance test as it ran: the run that passed, whether scripted or a real session, with each step's picture or output", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  // No run has passed yet: the steps stand without evidence.
  expect(await acceptanceAsRun(f.ctx, f.task)).toMatchObject({
    run: null,
    mode: null,
    steps: [{ id: "A1", evidence: [] }, { id: "A2" }, { id: "A3" }],
  })
  const add = (
    run: string,
    mode: "scripted" | "real-session",
    step: string,
    kind: "picture" | "output",
    pixel: number,
  ) =>
    recordEvidence(
      f.ctx,
      f.task,
      { run, mode, step, kind, buildRevision: "build-1" },
      kind === "picture" ? png(pixel) : new TextEncoder().encode(`run ${run} ${step}\n`),
    )
  const a1 = await add("it1", "scripted", "A1", "picture", 1)
  await add("it1", "scripted", "A2", "output", 0)
  const b1 = await add("it2", "real-session", "A1", "picture", 2)
  const b2 = await add("it2", "real-session", "A2", "output", 0)
  const b3 = await add("it2", "real-session", "A3", "picture", 3)
  // Only the run the verdicts passed counts, not the latest one and not the pictures picked afterwards.
  await passSteps(f, "it1")
  const scripted = await acceptanceAsRun(f.ctx, f.task)
  expect(scripted).toMatchObject({ run: "it1", mode: "scripted" })
  expect(scripted.steps.map((s) => s.evidence.map((e) => e.kind))).toEqual([
    ["picture"],
    ["output"],
    [],
  ])
  expect(scripted.steps[0]?.evidence[0]?.file).toBe(a1.file)
  expect(acceptanceMarkdown(scripted)).toStartWith("Passed in a scripted run (run it1).")
  await passSteps(f, "it2", undefined, { at: 5, mode: "real-session" })
  const real = await acceptanceAsRun(f.ctx, f.task)
  expect(real).toMatchObject({ run: "it2", mode: "real-session" })
  expect(real.steps.map((s) => s.evidence.map((e) => e.file))).toEqual([
    [b1.file],
    [b2.file],
    [b3.file],
  ])
  const text = acceptanceMarkdown(real)
  expect(text).toStartWith("Passed in a real agent session (run it2).")
  expect(text).toContain("### 1. The planner waits")
  expect(text).toContain(
    "- A1 · Finish the Plan in the terminal → the planner waits for its approval",
  )
  expect(text).toContain(`\`${b1.file}\``)
})

test("a run proves only the steps it was judged on; the rest claim nothing, on the page and in the pull request", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  const record = (step: string) =>
    recordEvidence(
      f.ctx,
      f.task,
      { run: "it1", mode: "scripted", step, kind: "output", buildRevision: "build-1" },
      new TextEncoder().encode(`run it1 ${step}\n`),
    )
  await record("A1")
  const second = await record("A2")
  const said = async () => {
    const acceptance = await acceptanceAsRun(f.ctx, f.task)
    const text = acceptanceMarkdown(acceptance)
    return {
      acceptance,
      text,
      proven: acceptance.steps.map((step) => stepsProven(acceptance, [step])),
      body: pullRequestBody(`# T\n\n## Done means\n\n${text}\n\n## Ship\n\nx\n`),
    }
  }
  // A pass of something else than a step proves none of them.
  await passRun(f, "it1")
  const none = await said()
  expect(none.proven).toEqual([false, false, false])
  expect(none.body.trim()).toBe("")

  await passSteps(f, "it1", ["A1"])
  const one = await said()
  expect(one.proven).toEqual([true, false, false])
  expect(one.acceptance).toMatchObject({ run: null, mode: null })
  expect(one.text).toStartWith("The independent review passed 1 of 3 steps.")
  expect(one.body).toContain("The planner waits")
  expect(one.body).not.toContain("Build here")
  // What the run recorded for the second step is still there to look at.
  expect(one.acceptance.steps[1]?.evidence).toEqual([
    { file: second.file as string, kind: "output" },
  ])

  await passSteps(f, "it1", ["A2", "A3"])
  expect((await said()).text).toStartWith("Passed in a scripted run (run it1).")
})

test("the pictures a verdict cites are listed by run, the latest run first, with their step and mode", async () => {
  const f = await fixture()
  const first = await recordEvidence(
    f.ctx,
    f.task,
    { run: "it1", mode: "scripted", step: "A1", kind: "picture", buildRevision: "build-1" },
    png(1),
  )
  const second = await recordEvidence(
    f.ctx,
    f.task,
    { run: "it2", mode: "real-session", step: "A1", kind: "picture", buildRevision: "build-1" },
    png(2),
  )
  const uncited = await recordEvidence(
    f.ctx,
    f.task,
    { run: "it2", mode: "real-session", kind: "output", buildRevision: "build-1" },
    new TextEncoder().encode("never cited\n"),
  )
  await f.ctx.fs.writeFile(
    verifyLogPath(f.task),
    `# Verify\n\n## Verification\n\n### Iteration 1\n\n- [PASS] acceptance A1: the screen shows the planner waiting — \`${second.file}\` and, before, \`${first.file}\`\n\n**Result:** pass\n`,
  )
  const runs = await citedEvidence(f.ctx, f.task)
  expect(runs.map((run) => [run.run, run.mode])).toEqual([
    ["it2", "real-session"],
    ["it1", "scripted"],
  ])
  expect(runs[0]?.files).toMatchObject([{ file: second.file, kind: "picture", step: "A1" }])
  expect(runs[1]?.files).toMatchObject([{ file: first.file, kind: "picture", step: "A1" }])
  expect(JSON.stringify(runs)).not.toContain(uncited.file)
})

test("a bug's acceptance test carries the baseline run recorded before the fix; a feature's carries none", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  const add = (run: string, step: string, kind: "picture" | "output", pixel: number) =>
    recordEvidence(
      f.ctx,
      f.task,
      { run, mode: "scripted", step, kind, buildRevision: "build-1" },
      kind === "picture" ? png(pixel) : new TextEncoder().encode(`run ${run} ${step}\n`),
    )
  // The baseline run at the commit before the fix, then the run that passed.
  const red = await add("base", "A1", "output", 0)
  const green = await add("fixed", "A1", "picture", 4)
  await passSteps(f, "fixed")
  const feature = await acceptanceAsRun(f.ctx, f.task)
  expect(feature.before).toBeUndefined()
  expect(feature.steps[0]?.evidence.map((e) => e.file)).toEqual([green.file])
  const bug = await acceptanceAsRun(f.ctx, { ...f.task, type: "bugfix" })
  expect(bug.run).toBe("fixed")
  expect(bug.before).toMatchObject({ run: "base", mode: "scripted" })
  expect(bug.before?.steps[0]?.evidence.map((e) => e.file)).toEqual([red.file])
})

test("a step left for the person keeps the pictures of the run that passed, and claims no pass", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  const add = (run: string, step: string, pixel: number) =>
    recordEvidence(
      f.ctx,
      f.task,
      { run, mode: "scripted", step, kind: "picture", buildRevision: "build-1" },
      png(pixel),
    )
  const base = await add("base", "A2", 1)
  const one = await add("it1", "A1", 2)
  const two = await add("it1", "A2", 3)
  await passRun(f, "it1")
  const round = (verdict: string, result: string) =>
    f.ctx.fs.writeFile(
      verifyLogPath(f.task),
      `# Verify\n\n## Verification\n\n### Iteration 1\n\n- [PASS] acceptance A1: seen\n- [${verdict}] acceptance A2: seen\n- [PASS] acceptance A3: seen\n\n**Result:** ${result}\n`,
    )
  const files = (steps: { evidence: { file: string }[] }[] = []) =>
    steps.map((step) => step.evidence.map((e) => e.file))

  await round("USER", "pass")
  const waiting = await acceptanceAsRun(f.ctx, { ...f.task, type: "bugfix" })
  expect(waiting).toMatchObject({ run: null, mode: null, before: { run: "base" } })
  expect(files(waiting.steps)).toEqual([[one.file], [two.file], []])
  expect(files(waiting.before?.steps)).toEqual([[], [base.file], []])
  expect(acceptanceMarkdown(waiting)).toStartWith("The independent review passed 2 of 3 steps.")

  // A later round that fails the step: the run that passed before it proves nothing now.
  await round("FAIL", "fail")
  const failed = await acceptanceAsRun(f.ctx, f.task)
  expect(files(failed.steps)).toEqual([[], [], []])
  expect(acceptanceMarkdown(failed)).toStartWith("The independent review passed 2 of 3 steps.")
})

test("a cited picture says what it proves, in the words of the verdict that cites it", async () => {
  const f = await fixture()
  const shot = await recordEvidence(
    f.ctx,
    f.task,
    { run: "it1", mode: "scripted", kind: "picture", buildRevision: "build-1" },
    png(7),
  )
  await f.ctx.fs.writeFile(
    verifyLogPath(f.task),
    `# Verify\n\n## Verification\n\n### Iteration 1\n\n- [PASS] dod T3: it works — \`${shot.file}\`\n- [PASS] scenario 5: it runs — \`${shot.file}\`\n- [PASS] done 4: it is met — \`${shot.file}\`\n\n**Result:** pass\n`,
  )
  const runs = await citedEvidence(f.ctx, f.task)
  // A card is a task, a Done means point is a point: neither wears the other's name.
  expect(runs[0]?.files[0]?.cites).toBe("Task T3, Scenario 5, Done means 4")
})

test("a judge that passed every acceptance step on cited files, without an evidence run, shows those files", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "verdicts"))
  const verdict = (step: string, file: string) =>
    `${JSON.stringify({ at: 5, item: `acceptance:${step}`, verdict: "pass", text: "ok", evidence: file })}\n`
  await f.ctx.fs.append(
    join(f.task.runtimeDir, "verdicts", "judge-1.jsonl"),
    verdict("A1", "evidence/it1-a1.txt") + verdict("A2", "evidence/a2.png"),
  )
  // One step still unjudged: nothing is claimed.
  expect((await acceptanceAsRun(f.ctx, f.task)).judged).toBeUndefined()
  await f.ctx.fs.append(
    join(f.task.runtimeDir, "verdicts", "judge-1.jsonl"),
    verdict("A3", "evidence/a3.txt"),
  )
  expect(await acceptanceAsRun(f.ctx, f.task)).toMatchObject({
    run: null,
    mode: null,
    judged: true,
    steps: [
      { id: "A1", evidence: [{ file: "evidence/it1-a1.txt", kind: "output" }] },
      { id: "A2", evidence: [{ file: "evidence/a2.png", kind: "picture" }] },
      { id: "A3", evidence: [{ file: "evidence/a3.txt", kind: "output" }] },
    ],
  })
})

// ---------------------------------------------------------------- a Plan that lists its test by Done means point

const POINTS_PLAN = `# Plan

## Done means

### 1. The binary prints its version.

| Step | Action | Expected |
|---|---|---|
| A1 | Run the built binary with \`--version\` | it prints the version and exits 0 |
| A2 | Run it with \`--help\` | the flag is listed |

### 2. An unknown flag still fails.

| Step | Action | Expected |
|---|---|---|
| A3 | Run it with an unknown flag | it exits 1 |

also A2

Runs as: a script on the built binary
`

test("a points Plan's acceptance test as it ran: a row per Done means point, a step that proves two under both", async () => {
  const f = await fixture()
  await writePlan(f, POINTS_PLAN)
  const add = (step: string, kind: "picture" | "output", pixel: number) =>
    recordEvidence(
      f.ctx,
      f.task,
      { run: "it1", mode: "scripted", step, kind, buildRevision: "build-1" },
      kind === "picture" ? png(pixel) : new TextEncoder().encode(`run it1 ${step}\n`),
    )
  const a1 = await add("A1", "picture", 1)
  const a2 = await add("A2", "output", 0)
  await passSteps(f, "it1")
  const run = await acceptanceAsRun(f.ctx, f.task)
  expect(run).toMatchObject({ run: "it1", mode: "scripted" })
  // Every step once, with its action and what passes apart.
  expect(run.steps.map((s) => [s.id, s.action, s.expected])).toEqual([
    ["A1", "Run the built binary with `--version`", "it prints the version and exits 0"],
    ["A2", "Run it with `--help`", "the flag is listed"],
    ["A3", "Run it with an unknown flag", "it exits 1"],
  ])
  expect(run.points?.map((p) => [p.n, p.text, p.steps.map((s) => s.id)])).toEqual([
    // The point's heading is its outcome, read without the closing full stop.
    [1, "The binary prints its version", ["A1", "A2"]],
    [2, "An unknown flag still fails", ["A2", "A3"]],
  ])
  // The shared step carries its output under both points.
  expect(run.points?.[1]?.steps[0]?.evidence).toEqual([{ file: a2.file, kind: "output" }])
  expect(run.points?.[0]?.steps[0]?.evidence).toEqual([{ file: a1.file, kind: "picture" }])
  // The Verify description names each point with its steps.
  const text = acceptanceMarkdown(run)
  expect(text).toContain("### 1. The binary prints its version\n")
  expect(text).toContain(
    `- A1 · Run the built binary with \`--version\` → it prints the version and exits 0 · \`${a1.file}\``,
  )
  expect(text.match(/- A2 · /g)).toHaveLength(2)
})

test("judged steps keep each step's own mode, and the file names the step that ran the other way (45a)", async () => {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "verdicts"))
  const verdict = (step: string, mode: string) =>
    `${JSON.stringify({ at: 5, item: `acceptance:${step}`, verdict: "pass", text: "ok", evidence: `evidence/${step}.txt`, run: `r-${step}`, mode })}\n`
  await f.ctx.fs.append(
    join(f.task.runtimeDir, "verdicts", "judge-1.jsonl"),
    verdict("A1", "scripted") + verdict("A2", "scripted") + verdict("A3", "real-session"),
  )
  const mixed = await acceptanceAsRun(f.ctx, f.task)
  expect(mixed).toMatchObject({ judged: true, mode: "scripted" })
  expect(mixed.steps.map((s) => s.mode)).toEqual(["scripted", "scripted", "real-session"])
  expect(acceptanceMarkdown(mixed)).toStartWith(
    "Passed in a scripted run, A3 in a real agent session (run r-A1).",
  )
})

async function carriedScreens(
  options: { changedStep?: boolean; missingProof?: boolean; unknownMode?: boolean } = {},
) {
  const f = await fixture()
  await writePlan(f, ACCEPTANCE_PLAN)
  const stepTexts = Object.fromEntries(
    (await acceptanceAsRun(f.ctx, f.task)).steps.map((step) => [step.id, step.text]),
  )
  const old: Awaited<ReturnType<typeof recordEvidence>>[] = []
  for (const step of ["A1", "A2", "A3"])
    old.push(
      await recordEvidence(
        f.ctx,
        f.task,
        {
          run: "original-run",
          mode: "real-session",
          step,
          kind: "output",
          buildRevision: "build-1",
        },
        new TextEncoder().encode(`original output for ${step}\n`),
      ),
    )
  const next = await recordEvidence(
    f.ctx,
    f.task,
    {
      run: "scoped-recheck",
      mode: "scripted",
      step: "A1",
      kind: "output",
      buildRevision: "build-2",
    },
    new TextEncoder().encode("rechecked output for A1\n"),
  )
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "judgements"))
  await f.ctx.fs.mkdir(join(f.task.runtimeDir, "verdicts"))
  for (const [id, iteration, after] of [
    ["round-1", 1, undefined],
    ["round-2", 2, { iteration: 1, head: "a".repeat(40) }],
  ] as const)
    await f.ctx.fs.writeFile(
      join(f.task.runtimeDir, "judgements", `${id}.json`),
      JSON.stringify({
        id,
        iteration,
        acceptance: ["A1", "A2", "A3"],
        stepTexts: {
          ...stepTexts,
          ...(iteration === 2 && options.changedStep ? { A2: "changed step text" } : {}),
        },
        ...(after === undefined ? {} : { after }),
      }),
    )
  const entry = (
    step: string,
    file: string | null,
    verdict: string,
    run: string,
    mode: string,
    at: number,
  ) =>
    JSON.stringify({
      at,
      item: `acceptance:${step}`,
      verdict,
      text: `observed \`${file}\``,
      evidence: file,
      ...(options.unknownMode && step === "A2" ? {} : { run, mode }),
    })
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "verdicts", "round-1.jsonl"),
    `${old
      .map((row, i) =>
        entry(`A${i + 1}`, row.file, i === 0 ? "fail" : "pass", "original-run", "real-session", 1),
      )
      .join("\n")}\n`,
  )
  await f.ctx.fs.writeFile(
    join(f.task.runtimeDir, "verdicts", "round-2.jsonl"),
    `${entry("A1", next.file, "pass", "scoped-recheck", "scripted", 2)}\n`,
  )
  await f.ctx.fs.writeFile(
    verifyLogPath(f.task),
    `# Verify

## Verification

### Iteration 1

**Assignment:** round-1
- [FAIL] acceptance A1: the first attempt failed — \`${old[0]?.file}\`
- [PASS] acceptance A2: the output matches — \`${old[1]?.file}\`
- [PASS] acceptance A3: the output matches — \`${old[2]?.file}\`
- [FAIL] review: fix A1
**Result:** fail

### Iteration 2

**Assignment:** round-2
- [PASS] acceptance A1: the fixed output matches — \`${next.file}\`
- [PASS] review: the changed code holds
**Result:** pass
`,
  )
  if (options.missingProof) await f.ctx.fs.remove(join(f.task.dir, old[1]?.file as string))
  if (options.unknownMode) {
    const path = join(f.task.dir, "records", "screens.json")
    const rows = JSON.parse(await f.ctx.fs.readFile(path)) as { file?: string }[]
    await f.ctx.fs.writeFile(path, JSON.stringify(rows.filter((row) => row.file !== old[1]?.file)))
  }
  return { ...f, old, next }
}

test("a scoped recheck keeps carried output links and their original run and mode", async () => {
  const f = await carriedScreens()
  const original = await f.ctx.fs.readFile(verifyLogPath(f.task))
  const view = await acceptanceAsRun(f.ctx, f.task)
  expect(view).toMatchObject({ run: "scoped-recheck", mode: "scripted" })
  expect(view.steps[1]).toMatchObject({
    id: "A2",
    run: "original-run",
    mode: "real-session",
    evidence: [{ file: f.old[1]?.file }],
  })
  expect(view.steps[2]).toMatchObject({
    id: "A3",
    run: "original-run",
    mode: "real-session",
    evidence: [{ file: f.old[2]?.file }],
  })
  const text = acceptanceMarkdown(view)
  expect(text).toContain(`\`${f.old[1]?.file}\` · run original-run`)
  expect(text).toContain("A2, A3 in a real agent session")
  const runs = await citedEvidence(f.ctx, f.task)
  expect(runs.find((run) => run.run === "original-run")).toMatchObject({
    mode: "real-session",
    files: [
      { file: f.old[1]?.file, cites: "Acceptance A2" },
      { file: f.old[2]?.file, cites: "Acceptance A3" },
    ],
  })
  expect(await f.ctx.fs.readFile(verifyLogPath(f.task))).toBe(original)
})

for (const options of [{ changedStep: true }, { missingProof: true }])
  test(`a recheck does not resurrect invalid carried proof: ${JSON.stringify(options)}`, async () => {
    const f = await carriedScreens(options)
    const view = await acceptanceAsRun(f.ctx, f.task)
    expect(view.steps.find((step) => step.id === "A2")?.evidence).toEqual([])
    expect(JSON.stringify(await citedEvidence(f.ctx, f.task))).not.toContain(
      f.old[1]?.file as string,
    )
    expect(view.steps.find((step) => step.id === "A3")?.evidence).toMatchObject([
      { file: f.old[2]?.file },
    ])
  })

test("a carried output without recorded run provenance stays linked without borrowing the new run", async () => {
  const f = await carriedScreens({ unknownMode: true })
  const step = (await acceptanceAsRun(f.ctx, f.task)).steps.find((row) => row.id === "A2")
  expect(step?.evidence).toMatchObject([{ file: f.old[1]?.file }])
  expect(step?.run).toBeUndefined()
  expect(step?.mode).toBeUndefined()
})
