// What a new artifact's comment says about its tokens: read from the design file, scaffold values
// because the repository has no design file, or scaffold values because the file holds no tokens.

import { describe, expect, test } from "bun:test"
import { productTokens, withTokens } from "../../src/core/artifact/tokens.ts"
import { memCtx } from "../helpers/memCtx.ts"

const TEMPLATE = "<!-- {{TOKENS_NOTE}} -->\n:root {\n{{TOKENS_LIGHT}}\n}"

test("local font mode preserves selected bytes, safe names and existing size limits", async () => {
  const { ctx, fs } = memCtx()
  await fs.atomicWrite(
    "/repo/DESIGN.md",
    '---\ntypography:\n  body:\n    fontFamily: "Geist, sans-serif"\n  command:\n    fontFamily: "Geist Mono, monospace"\n---\n',
  )
  const files = new Map([
    ["assets/fonts/geist-latin.woff2", new Uint8Array([0, 128, 255, 17])],
    ["assets/fonts/geist-mono-latin.woff2", new Uint8Array([240, 0, 9])],
    ["assets/fonts/geist-empty.woff2", new Uint8Array()],
    ["assets/fonts/geist-large.woff2", new Uint8Array(1000001)],
    ["assets/fonts/geist unsafe.woff2", new Uint8Array([3, 4])],
  ])
  ctx.git.run = async () => ({ code: 0, stdout: [...files.keys()].join("\0"), stderr: "" })
  ctx.fs.readBytes = async (path) => files.get(path.replace("/repo/", "")) ?? new Uint8Array()
  const local = await productTokens(ctx, "/repo", { fontMode: "files" })
  expect(local?.fontFiles).toHaveLength(3)
  expect(local?.fontFiles?.find((file) => file.name === "geist-latin.woff2")?.bytes).toEqual(
    files.get("assets/fonts/geist-latin.woff2"),
  )
  expect(
    local?.fontFiles?.every((file) => /^[A-Za-z0-9][A-Za-z0-9._-]*\.woff2$/.test(file.name)),
  ).toBe(true)
  expect(local?.faces.join("\n")).not.toContain("base64")
  expect(local?.faces.join("\n")).toContain("url(geist-mono-latin.woff2)")
  const embedded = await productTokens(ctx, "/repo")
  expect(embedded?.fontFiles).toBeUndefined()
  expect(embedded?.faces.join("\n")).toContain("data:font/woff2;base64,")
  expect(withTokens("{{TOKENS_NOTE}}", local)).toContain("font files sit beside this page")
})

/** The comment an artifact started in a repository holding `files` carries about its tokens. */
async function noteFor(files: Record<string, string>): Promise<string> {
  const { ctx, fs } = memCtx()
  for (const [path, text] of Object.entries(files)) await fs.atomicWrite(`/repo/${path}`, text)
  const page = withTokens(TEMPLATE, await productTokens(ctx, "/repo"))
  return /<!-- (.*) -->/.exec(page)?.[1] ?? ""
}

const PALETTE = `:root,
:root[data-theme="light"] {
  --ql-text-dim: #6b6b6b;
  --ql-text-on-accent: #ffffff;
}
@media (prefers-color-scheme: dark) {
  :root {
    --ql-text-dim: #a1a1a1;
    --ql-text-on-accent: #081522;
  }
}
`

describe("the dark block of a new artifact", () => {
  const darkBlock = async (files: Record<string, string>) => {
    const { ctx, fs } = memCtx()
    for (const [path, text] of Object.entries(files)) await fs.atomicWrite(`/repo/${path}`, text)
    const page = withTokens(
      "{{TOKENS_LIGHT}}\n--- dark ---\n{{TOKENS_DARK}}",
      await productTokens(ctx, "/repo"),
    )
    return page.split("--- dark ---")[1] ?? ""
  }
  const DESIGN = '---\ncolors:\n  text: "#171717"\n  text-dim: "#6b6b6b"\n---\n'

  test("a colour without a dark twin takes the product palette's dark value", async () => {
    const dark = await darkBlock({
      "DESIGN.md": DESIGN,
      "qualitylayer/src/ui/brand/palette.css": PALETTE,
    })
    expect(dark).toContain("--ql-text-dim: #a1a1a1;")
    expect(dark).not.toContain("--ql-text-dim: #6b6b6b")
    // No light fallback for a token the palette defines; `text` is not in the palette, so it stays marked.
    expect(dark).not.toMatch(/--ql-text-dim:[^\n]*no dark twin/)
    expect(dark).toMatch(/--ql-text: #171717; \/\* no dark twin/)
  })

  test("a palette colour the design file never names is added with both values", async () => {
    const dark = await darkBlock({
      "DESIGN.md": DESIGN,
      "qualitylayer/src/ui/brand/palette.css": PALETTE,
    })
    expect(dark).toContain("--ql-text-on-accent: #081522;")
  })

  test("without a palette the light value stays and is marked as such", async () => {
    const dark = await darkBlock({ "DESIGN.md": DESIGN })
    expect(dark).toContain("--ql-text-dim: #6b6b6b; /* no dark twin")
  })

  test("a twin the design file names wins over the palette", async () => {
    const dark = await darkBlock({
      "DESIGN.md": '---\ncolors:\n  text-dim: "#6b6b6b"\n  text-dim-dark: "#bbbbbb"\n---\n',
      "qualitylayer/src/ui/brand/palette.css": PALETTE,
    })
    expect(dark).toContain("--ql-text-dim: #bbbbbb;")
  })
})

describe("the tokens note of a new artifact", () => {
  test("a repository with no design file says none was found", async () => {
    expect(await noteFor({})).toContain("no design file was found in this repository")
  })

  test("a design file with empty frontmatter says the file holds no tokens, not that none was found", async () => {
    const note = await noteFor({ "DESIGN.md": "---\n---\n\n# Design\n\nProse only.\n" })
    expect(note).toContain("the design file holds no tokens")
    expect(note).toContain("DESIGN.md")
    expect(note).not.toContain("no design file was found")
  })

  test("a design file with no frontmatter at all holds no tokens either", async () => {
    const note = await noteFor({ "DESIGN.md": "# Design\n\nProse only.\n" })
    expect(note).toContain("the design file holds no tokens")
    expect(note).not.toContain("no design file was found")
  })

  test("a token-less file keeps the scaffold values on the page", async () => {
    const { ctx, fs } = memCtx()
    await fs.atomicWrite("/repo/DESIGN.md", "---\n---\n")
    const page = withTokens(TEMPLATE, await productTokens(ctx, "/repo"))
    expect(page).toContain("--ql-accent: #2563eb;")
  })

  test("a later design file that has tokens is still the one read", async () => {
    const note = await noteFor({
      "DESIGN.md": "---\n---\n",
      "app/DESIGN.md": '---\ncolors:\n  accent: "#ff0000"\n---\n',
    })
    expect(note).toContain("read from app/DESIGN.md")
    expect(note).not.toContain("holds no tokens")
  })

  test("an unrelated nested subproject DESIGN.md is not treated as the repository-wide design file", async () => {
    const proseOnly = await noteFor({
      "cv/DESIGN.md": "# CV design notes\n",
      "home-assistant/README.md": "# HA\n",
    })
    expect(proseOnly).toContain("no design file was found in this repository")
    expect(proseOnly).not.toContain("cv/DESIGN.md")

    const withTokens = await noteFor({
      "cv/DESIGN.md": '---\ncolors:\n  accent: "#ff0000"\n---\n',
      "home-assistant/README.md": "# HA\n",
    })
    expect(withTokens).toContain("no design file was found in this repository")
    expect(withTokens).not.toContain("cv/DESIGN.md")
  })

  test("an eponymous package folder matching the repository name is still discovered", async () => {
    const { ctx, fs } = memCtx()
    await fs.atomicWrite(
      "/qualitylayer/qualitylayer/DESIGN.md",
      '---\ncolors:\n  accent: "#2076c5"\n---\n',
    )
    const tokens = await productTokens(ctx, "/qualitylayer", { fontMode: "none" })
    expect(tokens?.source).toBe("qualitylayer/DESIGN.md")
    expect(tokens?.empty).toBe(false)
    expect(tokens?.colours.get("accent")?.light).toBe("#2076c5")
  })

  test("a nested primary product folder without tokens does not report a missing-tokens root file", async () => {
    const note = await noteFor({ "app/DESIGN.md": "# Prose only\n" })
    expect(note).toContain("no design file was found in this repository")
    expect(note).not.toContain("app/DESIGN.md")
  })
})

describe("a font installed as a Fontsource package", () => {
  const DESIGN = (family: string) =>
    `---\ntypography:\n  body:\n    fontFamily: "${family}, sans-serif"\n---\n`

  async function fontsIn(family: string, installed: string[]) {
    const { ctx, fs } = memCtx()
    await fs.atomicWrite("/repo/DESIGN.md", DESIGN(family))
    for (const path of installed) await fs.atomicWrite(`/repo/${path}`, "font")
    ctx.git.run = async (_root, args) => ({
      code: 0,
      stdout: args.some((arg) => arg.includes("package.json"))
        ? "package.json\0apps/board/package.json\0"
        : "",
      stderr: "",
    })
    ctx.fs.readBytes = async (path) => new TextEncoder().encode(await fs.readFile(path))
    return productTokens(ctx, "/repo", { fontMode: "files" })
  }

  test("is found in an app's own node_modules, by its Latin variable file", async () => {
    const files = "apps/board/node_modules/@fontsource-variable/figtree/files"
    const tokens = await fontsIn("Figtree Variable", [
      `${files}/figtree-latin-ext-wght-normal.woff2`,
      `${files}/figtree-latin-wght-italic.woff2`,
      `${files}/figtree-latin-wght-normal.woff2`,
    ])
    expect(tokens?.fontFiles?.map(({ name }) => name)).toEqual(["figtree-latin-wght-normal.woff2"])
    expect(tokens?.faces[0]).toContain('font-family: "Figtree Variable"')
    expect(tokens?.faces[0]).toContain("font-weight: 100 900")
    expect(withTokens("{{TOKENS_NOTE}}", tokens)).toContain("1 font file sits beside this page")
  })

  test("without a variable file, each usual weight has its own rule", async () => {
    const files = "node_modules/@fontsource/open-sans/files"
    const tokens = await fontsIn("Open Sans", [
      `${files}/open-sans-latin-300-normal.woff2`,
      `${files}/open-sans-latin-400-normal.woff2`,
      `${files}/open-sans-latin-700-normal.woff2`,
    ])
    expect(tokens?.faces.map((face) => /font-weight: ([\d ]+)/.exec(face)?.[1])).toEqual([
      "400",
      "700",
    ])
  })

  test("that is not installed still says so", async () => {
    const tokens = await fontsIn("Figtree", [])
    expect(withTokens("{{TOKENS_NOTE}}", tokens)).toContain("no font file was found")
  })
})
