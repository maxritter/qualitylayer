import { afterEach, expect, test } from "bun:test"
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function copyOverflowScripts(source: string, root: string) {
  await mkdir(join(root, "scripts"))
  const entries = await readdir(join(source, "scripts"))
  for (const name of entries) {
    if (/^(check-overflow|chrome)(-.+)?\.ts$/.test(name))
      await cp(join(source, "scripts", name), join(root, "scripts", name))
  }
}

test("an overflow-check build failure reports the compiler's rejected source and bounded diagnostic", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-overflow-diagnostic-"))
  roots.push(root)
  const source = join(import.meta.dir, "../..")
  await copyOverflowScripts(source, root)
  await cp(join(source, "src"), join(root, "src"), { recursive: true })
  await cp(join(source, "tsconfig.json"), join(root, "tsconfig.json"))
  await symlink(join(source, "node_modules"), join(root, "node_modules"), "dir")
  await writeFile(join(root, "src/ui/demo/main.tsx"), "export const broken = <div>\n")
  const child = Bun.spawn([process.execPath, "scripts/check-overflow.ts", "--require-render"], {
    cwd: root,
    env: { ...process.env, HOME: root, CHROME_PATH: process.execPath },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  const output = stdout + stderr
  expect(exit).toBe(1)
  expect(output).toContain("main.tsx")
  expect(output).toMatch(/Unexpected|Expected|Unterminated|Syntax Error/i)
  expect(output.length).toBeLessThan(8_000)
})

/** Runs the script in `cwd` (the checkout, or a copy with a changed coverage file) and returns its output. */
async function runScript(args: string[], cwd = join(import.meta.dir, "../..")) {
  const child = Bun.spawn([process.execPath, "scripts/check-overflow.ts", ...args], {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  })
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { output: stdout + stderr, exit }
}

test("the view list comes from the App Model's pages and includes the 200 px sidebar", async () => {
  const { output, exit } = await runScript(["--list-views"])
  expect(exit).toBe(0)
  expect(output).toMatch(/^model agent-build-outside\.html +sidebar 232 +\/\?moment=impl-outside#/m)
  // The sidebar's narrowest width is drawn for the page that shows a task needing the person.
  expect(output).toMatch(/^model agent-build-outside\.html +sidebar 200 /m)
  // Each page and state is listed once per sidebar width.
  const lines = output.split("\n").filter((l) => l.startsWith("model agent-build-outside.html "))
  expect(lines.length).toBe(2)
})

test("--only narrows the view list to the pages that match", async () => {
  const { output } = await runScript(["--list-views", "--only", "agent-build-outside"])
  const models = output.split("\n").filter((l) => l.startsWith("model "))
  expect(models.length).toBeGreaterThan(0)
  expect(models.every((l) => l.includes("agent-build-outside"))).toBe(true)
})

test("a page added to the App Model is checked without editing the script", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-overflow-views-"))
  roots.push(root)
  const source = join(import.meta.dir, "../..")
  await copyOverflowScripts(source, root)
  await cp(join(source, "src"), join(root, "src"), { recursive: true })
  await cp(join(source, "tsconfig.json"), join(root, "tsconfig.json"))
  await symlink(join(source, "node_modules"), join(root, "node_modules"), "dir")
  await mkdir(join(root, "artifacts/app/app-model"), { recursive: true })
  const page = (demo: string | null, status = "built") => ({ status, files: [], demo })
  await writeFile(
    join(root, "artifacts/app/app-model/coverage.json"),
    JSON.stringify({
      pages: {
        "brand-new-page.html": page("/app-demo/?moment=now&open=text:Files#/task/seven-demo"),
        // The same state under a second name is one view; a page with no demo link has none.
        "same-state.html": page("/app-demo/?open=text:Files&moment=now#/task/seven-demo"),
        "no-demo.html": page(null),
        "study-sheet.html": page("/app-demo/?moment=now#/home", "exploration"),
      },
    }),
  )
  const { output, exit } = await runScript(["--list-views"], root)
  expect(exit).toBe(0)
  const models = output.split("\n").filter((l) => l.startsWith("model "))
  expect(models.filter((l) => l.includes("brand-new-page.html")).length).toBe(2)
  expect(models.some((l) => l.includes("same-state.html"))).toBe(false)
  expect(models.some((l) => l.includes("no-demo.html"))).toBe(false)
  expect(models.some((l) => l.includes("study-sheet.html"))).toBe(false)
})

test("overflow shards partition every width/sidebar pair without losing or repeating a case", async () => {
  const cases = async (args: string[]) => {
    const result = await runScript(["--list-cases", ...args])
    expect(result.exit).toBe(0)
    return result.output
      .trim()
      .split("\n")
      .filter((line) => line.startsWith("case "))
  }
  const full = await cases([])
  const first = await cases(["--shard", "1/2"])
  const second = await cases(["--shard", "2/2"])
  expect(full).toEqual(
    [1440, 1024, 820].flatMap((width) =>
      [200, 232].map((sidebar) => `case width ${width} sidebar ${sidebar}`),
    ),
  )
  expect(first).toHaveLength(3)
  expect(second).toHaveLength(3)
  expect(first.every((line) => !second.includes(line))).toBe(true)
  expect([...first, ...second].sort()).toEqual([...full].sort())
  expect(first.every((line) => line.endsWith("sidebar 200"))).toBe(true)
  expect(second.every((line) => line.endsWith("sidebar 232"))).toBe(true)
})

test("invalid overflow shards fail before a build or browser can start", async () => {
  for (const value of ["", "0/2", "3/2", "1/7", "1/0", "one/two", "1.5/2"]) {
    const { output, exit } = await runScript(["--list-cases", "--shard", value])
    expect(exit).toBe(2)
    expect(output).toContain("--shard must be i/n")
  }
})
