import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test"
import { join } from "node:path"
import { crc32, deflateSync } from "node:zlib"
import { evidenceCmd } from "../../src/cli/commands/evidence.ts"
import { agentFileOf, folderDoc } from "../../src/core/docs/names.ts"
import { buildRevision } from "../../src/core/gate/revision.ts"
import { recordSliceCommit } from "../../src/core/git/build-start.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, patchReadme, saveStage } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import * as render from "../../src/server/render.ts"
import { findChrome } from "../../src/server/render.ts"
import { writeCardsTo } from "../helpers/cardFiles.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
const chrome = findChrome((name) => process.env[name])
beforeAll(ensureBuilt)
afterEach(() => {
  mock.restore()
  repo?.cleanup()
})

async function browserRepo(): Promise<TmpRepo> {
  if (chrome === null) throw new Error("The evidence capture test requires Chrome")
  const fixture = await tmpRepo()
  fixture.env.QUALITYLAYER_CHROME = chrome
  return fixture
}

function capturePng() {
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
    chunk("IDAT", deflateSync(Buffer.from([0, 0, 0, 0, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

for (const change of [
  "stable",
  "dirty-before",
  "staged-before",
  "untracked-before",
  "dirty-during",
  "commit",
  "artifact",
  "git-error",
] as const)
  test(`capture guard: ${change}`, async () => {
    repo = await tmpRepo()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    let task = await createTask(ctx, ref.data, "Capture guard", { type: "feature" })
    await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
    const source = join(repo.repo, "source.ts"),
      plan = join(task.dir, folderDoc("plan"))
    await ctx.fs.writeFile(source, "export const value = 1\n")
    await repo.git(["add", "source.ts"])
    await repo.git(["commit", "-qm", "Recorded source"])
    await recordSliceCommit(ctx, task, await repo.git(["rev-parse", "HEAD"]))
    task = await saveStage(ctx, task, "verify")
    await writeCardsTo(
      ctx.fs,
      join(task.dir, agentFileOf("implement")),
      "# Cards\n\n- [x] T1 source\n  - **Files:** `source.ts`, `fresh.ts`\n",
    )
    // The Plan's body; its frontmatter is the task's identity and stays.
    await ctx.fs.writeFile(
      plan,
      replaceBody(
        await ctx.fs.readFile(plan),
        '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n',
      ),
    )
    const revision = await buildRevision(ctx, task)
    if (change === "git-error") {
      const get = ctx.env.get
      ctx.env.get = (name) =>
        name === "GIT_CONFIG_COUNT"
          ? "1"
          : name === "GIT_CONFIG_KEY_0"
            ? "PRIVATE_GIT_DIAGNOSTIC"
            : name === "GIT_CONFIG_VALUE_0"
              ? "PRIVATE_GIT_VALUE"
              : get(name)
    }
    if (change === "dirty-before" || change === "staged-before")
      await ctx.fs.writeFile(source, "export const value = 2\n")
    if (change === "staged-before") await repo.git(["add", "source.ts"])
    if (change === "untracked-before")
      await ctx.fs.writeFile(join(repo.repo, "fresh.ts"), "export const fresh = true\n")
    spyOn(render, "findChrome").mockReturnValue("fixture-chrome")
    const shot = spyOn(render, "renderUrl").mockImplementation(async () => {
      if (change === "dirty-during" || change === "commit") {
        await ctx.fs.writeFile(source, "export const value = 2\n")
        if (change === "commit") {
          await repo.git(["add", "source.ts"])
          await repo.git(["commit", "-qm", "Moved source during render"])
        } else expect(await buildRevision(ctx, task)).toBe(revision)
      }
      if (change === "artifact")
        await ctx.fs.writeFile(
          plan,
          (await ctx.fs.readFile(plan)).replace("Settings</div>", "Changed</div>"),
        )
      return capturePng()
    })
    const result = await evidenceCmd(ctx, [
      "shot",
      "settings",
      "--url",
      "http://127.0.0.1:1234/settings",
      "--run",
      "r1",
      "--mode",
      "real-session",
    ])
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.error.message)
    // What is not committed yet is the change as it stands: it is captured like any other.
    const captured = change === "stable" || change.endsWith("before")
    expect(result.data).toMatchObject(
      captured
        ? { outcome: "captured", file: expect.stringMatching(/\.png$/) }
        : { outcome: expect.stringMatching(/^unavailable: /), file: null, shotDigest: null },
    )
    expect(shot).toHaveBeenCalledTimes(change === "git-error" ? 0 : 1)
    expect(JSON.stringify(result)).not.toContain("PRIVATE_GIT_")
    const rows = await Bun.file(join(task.dir, "records", "screens.json")).json()
    expect(rows).toHaveLength(1)
    expect(rows[0].outcome === "captured").toBe(captured)
  })

test("evidence shot records no-browser honestly for the exact planned surface", async () => {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(ctx, ref.data, "Capture settings", { type: "feature" })
  await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
  const dir = task.dir
  const plan = join(dir, folderDoc("plan"))
  await Bun.write(
    plan,
    replaceBody(
      await Bun.file(plan).text(),
      '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen"><h1>Settings</h1></div>\n```\n',
    ),
  )
  const reply = await repo.run(
    [
      "evidence",
      "shot",
      "settings",
      "--url",
      "http://127.0.0.1:1234/settings",
      "--height",
      "720",
      "--run",
      "r1",
      "--step",
      "a2",
      "--mode",
      "scripted",
    ],
    { env: { QUALITYLAYER_CHROME: "none" } },
  )
  expect(reply.json).toMatchObject({ ok: true, key: "settings", outcome: "skipped: no browser" })
  expect(reply.code).toBe(0)
  const rows = await Bun.file(join(dir, "records", "screens.json")).json()
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    run: "r1",
    step: "A2",
    mode: "scripted",
    kind: "picture",
    key: "settings",
    height: 720,
    outcome: "skipped: no browser",
    file: null,
  })
  for (const height of ["239", "8001", "720.5", "NaN"]) {
    const invalid = await repo.run(
      [
        "evidence",
        "shot",
        "settings",
        "--url",
        "http://127.0.0.1:1234",
        "--height",
        height,
        "--run",
        "r1",
        "--mode",
        "scripted",
      ],
      { env: { QUALITYLAYER_CHROME: "none" } },
    )
    expect(invalid.code).not.toBe(0)
    expect(invalid.stdout).toContain("--height")
  }
  const invented = await repo.run(
    [
      "evidence",
      "shot",
      "invented",
      "--url",
      "http://127.0.0.1:1234",
      "--run",
      "r1",
      "--mode",
      "scripted",
    ],
    { env: { QUALITYLAYER_CHROME: "none" } },
  )
  expect(invented.code).not.toBe(0)
})

test("a Plan drawn as one page names no screens: any name for one is taken", async () => {
  repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(ctx, ref.data, "Drawn plan", { type: "feature" })
  await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
  spyOn(render, "findChrome").mockReturnValue("fixture-chrome")
  spyOn(render, "renderUrl").mockResolvedValue(capturePng())
  const shot = (key: string) =>
    evidenceCmd(ctx, [
      "shot",
      key,
      "--url",
      "http://127.0.0.1:1234",
      "--run",
      "r1",
      "--mode",
      "scripted",
    ])
  const taken = await shot("billing-page")
  if (!taken.ok) throw new Error(taken.error.message)
  expect(taken.data).toMatchObject({ key: "billing-page", outcome: "captured", width: 1280 })
  expect((await shot("../billing")).ok).toBe(false)
})

test("evidence shot refuses a missing run or mode, and an unknown step, before recording anything", async () => {
  repo = await tmpRepo()
  for (const extra of [
    [],
    ["--run", "r1"],
    ["--mode", "scripted"],
    ["--run", "r1", "--mode", "manual"],
    ["--run", "r1", "--mode", "scripted", "--step", "1"],
  ]) {
    const reply = await repo.run([
      "evidence",
      "shot",
      "settings",
      "--url",
      "http://127.0.0.1:1234/settings",
      ...extra,
    ])
    expect(reply.code).not.toBe(0)
    expect(reply.stdout).toMatch(/--run|--mode|--step/)
  }
})

test("evidence shot rejects non-loopback URLs before attempting Chrome", async () => {
  repo = await tmpRepo()
  for (const url of ["https://example.com", "file:///tmp/a.html", "ws://localhost:1234"]) {
    const reply = await repo.run(["evidence", "shot", "settings", "--url", url])
    expect(reply.code).not.toBe(0)
    expect(reply.stdout).toContain("loopback")
  }
})

test.skipIf(chrome === null)(
  "two seeded routes keep their actual page keys, viewport, theme and selectors",
  async () => {
    repo = await browserRepo()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(ctx, ref.data, "Seeded screen pair", { type: "feature" })
    await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
    await ctx.fs.mkdir(join(task.dir, "artifacts", "review-demo"))
    await ctx.fs.writeFile(
      join(task.dir, "artifacts", "review-demo", "index.html"),
      '<meta name="viewport" content="width=390"><h1>Review</h1>',
    )
    const plan = join(task.dir, folderDoc("plan"))
    await ctx.fs.writeFile(
      plan,
      replaceBody(
        await ctx.fs.readFile(plan),
        '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n\n```artifact\nartifacts/review-demo/index.html\n```\n',
      ),
    )
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/unavailable")
          return new Response("Login required", { status: 401 })
        const page = new URL(request.url).pathname === "/settings" ? "settings" : "review"
        return new Response(
          `<style>body{margin:0;background:white;color:black}@media(prefers-color-scheme:dark){body{background:black;color:white}}</style><main id="${page}-root"><h1>${page}: synthetic seed only</h1></main>`,
          { headers: { "content-type": "text/html" } },
        )
      },
    })
    try {
      for (const [key, route, width, theme] of [
        ["settings", "settings", "1440", "light"],
        ["review-demo/index.html", "review", "390", "dark"],
      ]) {
        const result = await repo.run([
          "evidence",
          "shot",
          key ?? "",
          "--run",
          "r1",
          "--mode",
          "real-session",
          "--url",
          `${server.url}${route}?seed=fixture`,
          "--width",
          width ?? "",
          "--theme",
          theme ?? "",
          "--height",
          "720",
          "--wait-for",
          `#${route}-root`,
        ])
        expect(result.code, `${route} capture exit`).toBe(0)
        expect(result.json.ok, `${route} capture JSON success`).toBe(true)
        expect(result.json).toMatchObject({
          key,
          outcome: "captured",
          width: Number(width),
          height: 720,
          theme,
          waitFor: `#${route}-root`,
        })
        const png = Buffer.from(
          await Bun.file(join(task.dir, String(result.json.file))).arrayBuffer(),
        )
        expect(png.readUInt32BE(16)).toBe(Number(width))
        expect(png.readUInt32BE(20)).toBe(720)
        expect(result.json.imageWidth).toBe(Number(width))
        expect(result.json.imageHeight).toBe(720)
      }
      const rows = await Bun.file(join(task.dir, "records", "screens.json")).json()
      expect(rows.map((row: { key: string }) => row.key)).toEqual([
        "settings",
        "review-demo/index.html",
      ])
      expect(rows.every((row: { url: string }) => row.url.endsWith("?seed=fixture"))).toBe(true)
      expect(rows[0].shotDigest).not.toBe(rows[1].shotDigest)
      const unavailable = await repo.run([
        "evidence",
        "shot",
        "settings",
        "--run",
        "r1",
        "--mode",
        "real-session",
        "--url",
        `${server.url}unavailable`,
        "--width",
        "1440",
        "--theme",
        "light",
      ])
      expect(unavailable.code).toBe(0)
      expect(unavailable.json.ok).toBe(true)
      expect(unavailable.json).toMatchObject({
        outcome: "unavailable: Page answered HTTP 401",
        file: null,
        shotDigest: null,
      })
    } finally {
      server.stop(true)
    }
  },
)

test.skipIf(chrome === null)(
  "clicking through reaches a dialog, the picture crops to it, and a missing click target is recorded as unavailable",
  async () => {
    repo = await browserRepo()
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(ctx, ref.data, "Dialog capture", { type: "feature" })
    await patchReadme(ctx, task, { base: (await repo.git(["rev-parse", "HEAD"])).trim() })
    const plan = join(task.dir, folderDoc("plan"))
    await ctx.fs.writeFile(
      plan,
      replaceBody(
        await ctx.fs.readFile(plan),
        '# Plan\n\n## Interface\n\n```wireframe\nname: settings\nsurface: desktop\n\n<div class="screen">Settings</div>\n```\n',
      ),
    )
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        new Response(
          `<style>body{margin:0}#dialog{position:fixed;left:40px;top:30px;width:300px;height:200px;background:#ccc}</style>
<main id="root"><button id="open" onclick="setTimeout(() => { document.body.insertAdjacentHTML('beforeend', '<div id=dialog role=dialog><button id=confirm>Share</button></div>') }, 60)">Share</button></main>`,
          { headers: { "content-type": "text/html" } },
        ),
    })
    try {
      const shot = await repo.run([
        "evidence",
        "shot",
        "settings",
        "--run",
        "r1",
        "--mode",
        "real-session",
        "--url",
        server.url.href,
        "--width",
        "800",
        "--height",
        "600",
        "--wait-for",
        "#root",
        "--click",
        "#open",
        "--crop",
        "#dialog",
      ])
      expect(shot.code).toBe(0)
      expect(shot.json.ok).toBe(true)
      expect(shot.json).toMatchObject({
        outcome: "captured",
        clicks: ["#open"],
        crop: "#dialog",
        imageWidth: 300,
        imageHeight: 200,
      })
      const missing = await repo.run([
        "evidence",
        "shot",
        "settings",
        "--run",
        "r1",
        "--mode",
        "real-session",
        "--url",
        server.url.href,
        "--width",
        "801",
        "--click",
        "#nothing-here",
      ])
      expect(missing.code).toBe(0)
      expect(missing.json.ok).toBe(true)
      expect(missing.json).toMatchObject({
        outcome: "unavailable: click selector #nothing-here unavailable",
        file: null,
      })
      const many = await repo.run([
        "evidence",
        "shot",
        "settings",
        "--run",
        "r1",
        "--mode",
        "real-session",
        "--url",
        server.url.href,
        "--width",
        "802",
        ...Array.from({ length: 6 }, () => ["--click", "#open"]).flat(),
      ])
      expect(many.code).toBe(0)
      expect(many.json.ok).toBe(true)
      expect(many.json).toMatchObject({
        outcome: "unavailable: at most 5 clicks are taken",
      })
      const empty = await repo.run([
        "evidence",
        "shot",
        "settings",
        "--run",
        "r1",
        "--mode",
        "real-session",
        "--url",
        server.url.href,
        "--click",
      ])
      expect(empty.code).not.toBe(0)
      expect(empty.stdout).toContain("--click")
    } finally {
      server.stop(true)
    }
  },
)
