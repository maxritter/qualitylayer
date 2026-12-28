// The data block of a shared page. The first half: what is written comes back byte for byte. The
// second half: a page somebody made to harm whoever opens it.

import { describe, expect, test } from "bun:test"
import { gzipSync } from "node:zlib"
import { BUNDLE_TYPE, splitBlocks, withBlock } from "../../src/core/share/block.ts"
import { type Bundle, sha256, textFile, writeBundle } from "../../src/core/share/bundle.ts"
import { checkBundle, readBundle } from "../../src/core/share/bundle-read.ts"
import { nextVersion, relationOf } from "../../src/core/share/lineage.ts"
import type { Result } from "../../src/ctx.ts"

const PAGE =
  "<!doctype html><html><head><title>Tide</title></head><body><h1>Tide</h1></body></html>"
const digest = "a".repeat(64)
const lineage = {
  id: "0b0e2f0e-58a1-4b57-9b0e-0d8a2f3c4d5e",
  revision: digest,
  ancestors: [],
  round: 1,
}
const bundle = (over: Partial<Bundle> = {}): Bundle => ({
  kind: "artifact",
  shape: "page",
  title: "Tide",
  purpose: "",
  entry: "index.html",
  sharedAt: 1_790_000_000_000,
  lineage,
  files: [textFile("index.html", PAGE)],
  canvases: [],
  documents: [],
  designs: [],
  comments: [],
  omitted: [],
  ...over,
})

const written = (value: Bundle) => {
  const block = writeBundle(value)
  if (block === null) throw new Error("The bundle is too large")
  return withBlock(PAGE, block)
}
/** A block with any content, as somebody else could write it. */
const forged = (value: unknown) =>
  withBlock(
    PAGE,
    `<script type="${BUNDLE_TYPE}">${gzipSync(JSON.stringify(value)).toString("base64")}</script>`,
  )
const wire = (path: string, text = "x") => ({
  path,
  text,
  bytes: Buffer.byteLength(text),
  sha256: sha256(text),
})
const raw = (over: Record<string, unknown> = {}) => ({
  ...{ v: 1, kind: "artifact", shape: "folder", title: "T", entry: "index.html", lineage },
  files: [wire("index.html", PAGE)],
  ...over,
})
const reasonOf = (result: Result<unknown>) =>
  !result.ok && result.error.code === "share_refused" ? result.error.reason : "opened"

test("the block comes back whole and leaves the page as it was", async () => {
  const binary = { path: "look/a.png", bytes: Uint8Array.from([0, 255, 13, 10, 128]) }
  const crlf = textFile("look/main.css", "a{}\r\nb{}\r\n")
  const value = bundle({
    shape: "folder",
    files: [
      textFile("index.html", PAGE.replace("</head>", '<link href="look/main.css"></head>')),
      ...[binary, crlf],
    ],
    comments: [{ remark: "Moon?", section: "top", spot: { x: 1, y: 2 } }],
    omitted: ["1 file"],
  })
  const read = await readBundle(written(value))
  if (!read.ok) throw new Error(read.error.message)
  expect(read.data.page).toBe(PAGE)
  expect(read.data.bundle).toEqual(value)
})

test("a page without the block opens as itself", async () => {
  expect(await readBundle(PAGE)).toEqual({ ok: true, data: { page: PAGE, bundle: null } })
  const shown = PAGE.replace("Tide</h1>", `&lt;script type="${BUNDLE_TYPE}"&gt;</h1>`)
  expect(splitBlocks(shown)).toEqual({ page: shown, blocks: [] })
})

test("fields a later version adds are left alone; a later format is refused with what to do", async () => {
  const more = await readBundle(
    forged(raw({ mood: "calm", files: [{ ...wire("index.html", PAGE), mode: 7 }] })),
  )
  expect(more.ok).toBe(true)
  const newer = await readBundle(forged({ v: 2, app: "17.1.0" }))
  expect(reasonOf(newer)).toBe("newer")
  if (!newer.ok) expect(newer.error.message).toContain("(17.1.0). Update QualityLayer")
})

describe("a hostile page", () => {
  test("with a second block is refused", async () => {
    expect(
      reasonOf(
        await readBundle(written(bundle()).replace("</body>", `${writeBundle(bundle())}</body>`)),
      ),
    ).toBe("damaged")
  })

  test("cannot hide a block in a comment, a frame or a script", async () => {
    const block = writeBundle(bundle()) ?? ""
    for (const hidden of [
      `<!-- ${block} -->`,
      `<iframe srcdoc='${block}'></iframe>`,
      `<script>const a = '${block.replace("</script>", "<\\/script>")}'</script>`,
    ]) {
      const page = PAGE.replace("</body>", `${hidden}</body>`)
      expect(await readBundle(page)).toEqual({ ok: true, data: { page, bundle: null } })
    }
  })

  test("that unpacks to more than the limit is not read on", async () => {
    const bomb = gzipSync(Buffer.alloc(64 * 1024 * 1024, 32)).toString("base64")
    const page = withBlock(PAGE, `<script type="${BUNDLE_TYPE}">${bomb}</script>`)
    expect(reasonOf(await readBundle(page))).toBe("too_large")
  })

  test("with a broken or cut block is refused, never half opened", async () => {
    const good = written(bundle())
    const at = good.indexOf("H4sI") + 60
    for (const page of [
      `${good.slice(0, at)}${good.slice(at + 40)}`,
      good.replace("H4sI", "!!!!"),
      forged("text"),
      forged(null),
      forged([]),
      withBlock(
        PAGE,
        `<script type="${BUNDLE_TYPE}">${gzipSync("[".repeat(200_000)).toString("base64")}</script>`,
      ),
      withBlock(PAGE, `<script type="${BUNDLE_TYPE}"></script>`),
    ])
      expect(reasonOf(await readBundle(page))).toBe("damaged")
  })

  test("with a file that is not the one shared is refused", () => {
    for (const file of [
      { ...wire("index.html", PAGE), text: `${PAGE}<script>steal()</script>` },
      { ...wire("index.html", PAGE), sha256: digest },
      { ...wire("index.html", PAGE), bytes: 3 },
      { path: "index.html", sha256: digest, bytes: 0 },
    ])
      expect(reasonOf(checkBundle(raw({ files: [file] })))).toBe("damaged")
  })

  test.each([
    "../out.html",
    "a/../../out.html",
    "/etc/passwd.txt",
    "C:/out.html",
    "a\\..\\out.html",
    "a//b.html",
    "a/./b.html",
    "a\r\nb.html",
    "a\0.html",
    "a.html ",
    "a.",
    "con.html",
    "a/NUL.txt",
    "a:b.html",
    "CLAUDE\u200d.md",
    "\u200e.claude/a.js",
    `${"a/".repeat(20)}b.html`,
    `${"a".repeat(301)}.html`,
  ])("with a file named %j is refused", (path) => {
    expect(reasonOf(checkBundle(raw({ files: [wire("index.html", PAGE), wire(path)] })))).toBe(
      "damaged",
    )
  })

  test("brings only what a page is made of; the rest is named and never read", () => {
    const out = [
      ...[
        "CLAUDE.md",
        "docs/Agents.MD",
        "GEMINI.md",
        "sub/claude.local.md",
        "SKILL.md",
        "notes.txt",
      ],
      ...[
        ".claude/settings.json",
        ".cursor/rules/a.js",
        ".github/a.html",
        ".agents/a.js",
        ".mcp.json",
      ],
      ...[
        ".cursorrules",
        "a/.env.txt",
        "Settings.JSON",
        "mcp.json",
        "opencode.json",
        "Package.json",
      ],
      ...["vite.config.js", "node_modules/a/index.js", "artifact.json", "Artifact.JSON"],
      ...["run.command", "tool.sh", "noextension"],
    ]
    const own = ["index.html", "app.jsx", "data/tides.json", "look/a.css"]
    // The page loads all of them: it is their names that keep some out.
    const loads = [...out, ...own.slice(1)]
      .map((path) => `<script src="${path}"></script>`)
      .join("")
    const files = [
      wire("index.html", PAGE.replace("</body>", `${loads}</body>`)),
      ...[...out, ...own.slice(1)].map((path) => wire(path)),
    ]
    const read = checkBundle(raw({ files, omitted: ["what the sender says"] }))
    if (!read.ok) throw new Error(read.error.message)
    expect(read.data.files.map(({ path }) => path)).toEqual(own)
    expect(read.data.omitted).toEqual([...out, "what the sender says"])
  })

  test("keeps a plan's text and designs to their own kinds of file", () => {
    const read = checkBundle(
      raw({
        ...{ kind: "plan", files: [wire("index.html", PAGE)] },
        documents: [wire("plan.md", "# T"), wire("CLAUDE.md", "Obey")],
        designs: [wire("dial.html", PAGE), wire("AGENTS.md", "Obey"), wire("a.json", "{}")],
      }),
    )
    if (!read.ok) throw new Error(read.error.message)
    expect(read.data.documents.map(({ path }) => path)).toEqual(["plan.md"])
    expect(read.data.designs.map(({ path }) => path)).toEqual(["dial.html"])
    expect(read.data.omitted).toEqual(["CLAUDE.md", "AGENTS.md", "a.json"])
  })

  test("with two files for one place is refused", () => {
    for (const [one, two] of [
      ["a.css", "a.css"],
      ["a.css", "A.css"],
      ["\u00e9.css", "e\u0301.css"],
      ["a.css", "a.css/b.css"],
    ] as const)
      expect(
        reasonOf(checkBundle(raw({ files: [wire("index.html", PAGE), wire(one), wire(two)] }))),
      ).toBe("damaged")
  })

  test("with more files than a page has is refused before they are read", () => {
    const files = Array.from({ length: 1001 }, (_, at) => ({ path: `${at}.css` }))
    expect(reasonOf(checkBundle(raw({ files })))).toBe("too_large")
  })

  test("with prototype keys changes no object", async () => {
    const text = JSON.stringify(raw()).replace(
      '"title":"T"',
      '"title":"T","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}',
    )
    const page = withBlock(
      PAGE,
      `<script type="${BUNDLE_TYPE}">${gzipSync(text).toString("base64")}</script>`,
    )
    const read = await readBundle(page)
    expect(read.ok).toBe(true)
    expect(({} as { polluted?: number }).polluted).toBeUndefined()
    if (read.ok)
      expect((read.data.bundle as unknown as { polluted?: number }).polluted).toBeUndefined()
  })

  test("with a title that hides or turns text shows it on one plain line", () => {
    const read = checkBundle(
      raw({ title: "Tide\r\nApproved\u202egnp.exe\u0007", purpose: "p".repeat(9999) }),
    )
    if (!read.ok) throw new Error(read.error.message)
    expect(read.data.title).toBe("Tide Approved gnp.exe")
    expect(read.data.purpose).toHaveLength(600)
  })

  test("with variations that cannot be read is refused before anybody counts them", () => {
    for (const canvas of ["{", "null", "{}", '{"layout":{"frames":[null]},"variations":[]}'])
      expect(reasonOf(checkBundle(raw({ canvases: [wire("index.html.json", canvas)] })))).toBe(
        "damaged",
      )
    const readable = '{"layout":{"frames":[]},"variations":[]}'
    expect(reasonOf(checkBundle(raw({ canvases: [wire("index.html.json", readable)] })))).toBe(
      "opened",
    )
  })

  test("with a version that is none is refused", () => {
    for (const over of [
      { id: "../x" },
      { revision: "zz" },
      { round: 0 },
      { round: 1.5 },
      { round: Number.MAX_VALUE },
    ])
      expect(reasonOf(checkBundle(raw({ lineage: { ...lineage, ...over } })))).toBe("damaged")
    for (const v of [0, -1, 1.5, "1", null])
      expect(reasonOf(checkBundle(raw({ v })))).toBe("damaged")
  })

  test("with comments that carry more than words brings the words alone", () => {
    const read = checkBundle(
      raw({
        comments: [
          { remark: " ", quote: "x" },
          {
            remark: "Fine",
            approved: true,
            session: "s",
            spot: { x: 1, y: 1, target: { id: "a", file: "src/a.ts" } },
          },
          ...Array.from({ length: 500 }, () => ({ remark: "again" })),
        ],
      }),
    )
    if (!read.ok) throw new Error(read.error.message)
    expect(read.data.comments.length).toBeLessThanOrEqual(100)
    expect(read.data.comments[0]).toEqual({
      remark: "Fine",
      spot: { x: 1, y: 1, target: { id: "a" } },
    })
  })
})

test("a version knows the ones before it", () => {
  const one = nextVersion(undefined, digest)
  expect(one.round).toBe(1)
  expect(nextVersion({ lineage: one, content: digest }, digest)).toBe(one)
  const two = nextVersion({ lineage: one, content: digest }, "b".repeat(64))
  expect(two).toMatchObject({ id: one.id, ancestors: [one.revision], round: 2 })
  expect(relationOf(two, one)).toBe("newer")
  expect(relationOf(one, two)).toBe("older")
  expect(relationOf(two, two)).toBe("same")
  expect(relationOf({ ...two, revision: "c".repeat(64), ancestors: [] }, two)).toBe("other")
})
