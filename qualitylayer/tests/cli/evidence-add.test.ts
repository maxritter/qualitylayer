import { afterEach, expect, test } from "bun:test"
import { join } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { evidenceCmd } from "../../src/cli/commands/evidence.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { evidenceByRun, screenPairs } from "../../src/core/review/screens.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
afterEach(() => repo?.cleanup())

function png(pixel = 0): Buffer {
  const chunk = (name: string, bytes: Buffer) => {
    const type = Buffer.from(name),
      size = Buffer.alloc(4),
      sum = Buffer.alloc(4)
    size.writeUInt32BE(bytes.length)
    sum.writeUInt32BE(crc32(Buffer.concat([type, bytes])))
    return Buffer.concat([size, type, bytes, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, pixel, 0, 0, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

async function fixture() {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(ctx, ref.data, "Add evidence", { type: "feature" })
  await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
  const picture = join(repo.root, "shot.png")
  const output = join(repo.root, "run.txt")
  await Bun.write(picture, png())
  await Bun.write(output, "12 pass\n0 fail\n")
  return { ctx, task, picture, output }
}

const flags = (run: string, mode: string, step?: string) => [
  "--run",
  run,
  "--mode",
  mode,
  ...(step === undefined ? [] : ["--step", step]),
]

test("evidence add copies a picture into evidence/ and an output into records/, and records the run", async () => {
  const f = await fixture()
  const shot = await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted", "A1"), f.picture])
  const text = await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted", "a2"), f.output])
  if (!shot.ok || !text.ok) throw new Error("not recorded")
  const picture = shot.data as { file: string }
  const output = text.data as { file: string }
  expect(picture).toMatchObject({ run: "r1", step: "A1", mode: "scripted", kind: "picture" })
  expect(output).toMatchObject({ run: "r1", step: "A2", mode: "scripted", kind: "output" })
  expect(picture.file).toMatch(/^evidence\/screen-[a-f0-9]{24}\.png$/)
  expect(output.file).toMatch(/^records\/output-[a-f0-9]{24}\.txt$/)
  expect(await Bun.file(join(f.task.dir, picture.file)).bytes()).toEqual(
    new Uint8Array(await Bun.file(f.picture).arrayBuffer()),
  )
  expect(await Bun.file(join(f.task.dir, output.file)).text()).toBe("12 pass\n0 fail\n")
  const [run] = await evidenceByRun(f.ctx, f.task)
  expect(run).toMatchObject({ run: "r1", mode: "scripted" })
  expect(run?.records.map((row) => row.kind)).toEqual(["picture", "output"])
})

test("a relative path is read from the folder the command runs in; a step is optional", async () => {
  const f = await fixture()
  await Bun.write(join(repo.repo, "run.txt"), "ok\n")
  const reply = await evidenceCmd(f.ctx, ["add", ...flags("r1", "real-session"), "run.txt"])
  if (!reply.ok) throw new Error(reply.error.message)
  expect(reply.data).toMatchObject({ kind: "output", mode: "real-session" })
  expect((await evidenceByRun(f.ctx, f.task))[0]?.records[0]?.step).toBeUndefined()
})

test("evidence add refuses a missing run or mode, an unknown mode or step, and anything but one file", async () => {
  const f = await fixture()
  const before = await evidenceByRun(f.ctx, f.task)
  const refused: string[][] = [
    ["add", "--mode", "scripted", f.picture],
    ["add", "--run", "r1", f.picture],
    ["add", ...flags("r1", "manual"), f.picture],
    ["add", ...flags("r1", "scripted", "1"), f.picture],
    ["add", ...flags("r1", "scripted", "A0"), f.picture],
    ["add", ...flags("r1", "scripted", "step-1"), f.picture],
    ["add", ...flags("../r1", "scripted"), f.picture],
    ["add", ...flags("r1", "scripted"), "--theme", "dark", f.picture],
    ["add", ...flags("r1", "scripted")],
    ["add", ...flags("r1", "scripted"), f.picture, f.output],
    ["add", ...flags("r1", "scripted"), join(repo.root, "missing.png")],
  ]
  for (const args of refused) {
    const reply = await evidenceCmd(f.ctx, args)
    expect(reply.ok).toBe(false)
    if (!reply.ok) expect(reply.error.code).toBe("bad_args")
  }
  expect(await evidenceByRun(f.ctx, f.task)).toEqual(before)
})

// A judge wrote `evidence add … <file> --task <slug>` and got "Unknown evidence option", with no
// word of which. `--task` is taken wherever it stands, as every other command takes it, and an
// option that is not known is named.
test("--task is taken in any position and form, and an unknown option is named", async () => {
  const f = await fixture()
  const ref = await resolveRepo(f.ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const other = await createTask(f.ctx, ref.data, "Another task", { type: "feature" })
  await patchReadme(f.ctx, other, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
  // One output file a run, so no two records are the same bytes.
  const outputs: string[] = []
  for (const n of [1, 2, 3, 4]) {
    const file = join(repo.root, `run-${n}.txt`)
    await Bun.write(file, `run ${n}: 12 pass\n`)
    outputs.push(file)
  }
  const [o1, o2, o3, o4] = outputs as [string, string, string, string]
  const forms = [
    ["add", ...flags("r1", "scripted"), o1, "--task", other.slug],
    ["add", "--task", other.slug, ...flags("r2", "scripted"), o2],
    ["--task", other.slug, "add", ...flags("r3", "scripted"), o3],
    ["add", ...flags("r4", "scripted"), o4, `--task=${other.slug}`],
  ]
  for (const [i, args] of forms.entries()) {
    const reply = await evidenceCmd(f.ctx, args)
    expect(reply.ok, args.join(" ")).toBe(true)
    // Recorded with the task that was named (its newest run; a task lists its latest runs).
    expect((await evidenceByRun(f.ctx, other))[0]?.run, args.join(" ")).toBe(`r${i + 1}`)
  }
  // Never with the one the session works on.
  expect(await evidenceByRun(f.ctx, f.task)).toEqual([])
  const unknown = await evidenceCmd(f.ctx, ["add", ...flags("r5", "scripted"), "--bogus", f.output])
  expect(unknown.ok).toBe(false)
  if (!unknown.ok) expect(unknown.error.message).toContain("--bogus")
  const shot = await evidenceCmd(f.ctx, [
    "shot",
    "home",
    "--url",
    "http://127.0.0.1:9/",
    ...flags("r6", "scripted"),
    "--colour",
    "red",
  ])
  expect(shot.ok).toBe(false)
  if (!shot.ok) expect(shot.error.message).toContain("--colour")
  const missing = await evidenceCmd(f.ctx, ["add", ...flags("r7", "scripted"), f.output, "--task"])
  expect(missing.ok).toBe(false)
  if (!missing.ok) expect(missing.error.message).toContain("--task needs a task")
})

test("a file that is neither a PNG nor text is refused, and a run keeps one mode", async () => {
  const f = await fixture()
  const binary = join(repo.root, "blob.bin")
  await Bun.write(binary, new Uint8Array([1, 2, 0, 3]))
  const brokenPng = join(repo.root, "broken.png")
  await Bun.write(brokenPng, png().subarray(0, 40))
  for (const file of [binary, brokenPng])
    expect((await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted"), file])).ok).toBe(false)
  expect(await evidenceByRun(f.ctx, f.task)).toEqual([])
  expect((await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted"), f.output])).ok).toBe(true)
  const changed = await evidenceCmd(f.ctx, ["add", ...flags("r1", "real-session"), f.picture])
  expect(changed.ok).toBe(false)
  if (!changed.ok) expect(changed.error.message).toContain("recorded as scripted")
})

test("evidence add distinguishes missing, non-regular, and oversize (>2 MB) files with actionable recovery", async () => {
  const f = await fixture()
  const missing = await evidenceCmd(f.ctx, [
    "add",
    ...flags("r1", "scripted"),
    join(repo.root, "does-not-exist.txt"),
  ])
  expect(missing.ok).toBe(false)
  if (!missing.ok) expect(missing.error.message).toContain("does not exist")

  const dir = await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted"), repo.root])
  expect(dir.ok).toBe(false)
  if (!dir.ok) expect(dir.error.message).toContain("not a regular file")

  const huge = join(repo.root, "huge.txt")
  await Bun.write(huge, "a".repeat(2 * 1024 * 1024 + 64))
  const oversize = await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted"), huge])
  expect(oversize.ok).toBe(false)
  if (!oversize.ok) {
    expect(oversize.error.message).toContain("2 MB evidence limit")
    expect(oversize.error.message).toContain("Crop or lower the screenshot scale")
    expect(oversize.error.message).toContain("shorter command-output excerpt")
  }
  expect(await evidenceByRun(f.ctx, f.task)).toEqual([])
})

test("--screen names what an own picture shows, so it stands beside the planned drawing", async () => {
  const f = await fixture()
  const plan = join(f.task.dir, folderDoc("plan"))
  await Bun.write(
    plan,
    replaceBody(
      await Bun.file(plan).text(),
      '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n',
    ),
  )
  const added = await evidenceCmd(f.ctx, [
    "add",
    ...flags("r1", "scripted"),
    "--screen",
    "settings",
    "--theme",
    "dark",
    f.picture,
  ])
  if (!added.ok) throw new Error(added.error.message)
  expect(added.data).toMatchObject({ key: "settings", theme: "dark", outcome: "captured" })
  const [pair] = await screenPairs(f.ctx, f.task)
  expect(pair).toMatchObject({ key: "settings", outcome: "captured", stale: false })
  expect(pair?.file).toBe((added.data as { file: string }).file)
  for (const args of [
    ["--screen", "../x", f.picture],
    ["--screen", "settings", f.output],
    ["--screen", "settings", "--theme", "blue", f.picture],
  ])
    expect((await evidenceCmd(f.ctx, ["add", ...flags("r1", "scripted"), ...args])).ok).toBe(false)
})

test("a picture a drawn page shows is kept, however many runs come after it", async () => {
  const f = await fixture()
  const shown = await evidenceCmd(f.ctx, ["add", ...flags("r0", "scripted"), f.picture])
  if (!shown.ok) throw new Error(shown.error.message)
  const { file } = shown.data as { file: string }
  await Bun.write(
    join(f.task.dir, "artifacts", "page-verify.html"),
    `<!doctype html><html lang="en"><body><img data-ql-evidence="${file}" alt="Built"></body></html>`,
  )
  for (let n = 1; n <= 5; n++) {
    const output = join(repo.root, `later-${n}.txt`)
    await Bun.write(output, `run ${n}\n`)
    expect((await evidenceCmd(f.ctx, ["add", ...flags(`r${n}`, "scripted"), output])).ok).toBe(true)
  }
  expect((await evidenceByRun(f.ctx, f.task)).map(({ run }) => run)).toContain("r0")
  expect(await Bun.file(join(f.task.dir, file)).exists()).toBe(true)
})
