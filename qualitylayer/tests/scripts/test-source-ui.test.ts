import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testUiResolver } from "../../scripts/test-ui-assets.ts"
import { writeTestUiReceipt } from "../../scripts/test-ui-receipt.ts"

test("source imports consume the private build's UI without populating the live output folder", async () => {
  const home = mkdtempSync(join(tmpdir(), "ql-source-ui-"))
  const root = join(home, "qualitylayer")
  for (const folder of ["scripts", "src/server", "src/ui", "tests/server", "home", "tmp"])
    mkdirSync(join(root, folder), { recursive: true })
  for (const file of [
    "test.ts",
    "test-args.ts",
    "test-env.ts",
    "test-lifecycle.ts",
    "test-locked.ts",
    "unlocked.ts",
    "test-output.ts",
    "test-reaper.ts",
    "test-run-record.ts",
    "test-runtime.ts",
    "test-source-snapshot.ts",
    "test-summary.ts",
    "test-sweep.ts",
    "test-ui-assets.ts",
    "test-ui-preload.ts",
    "test-ui-receipt.ts",
    "test-worker.ts",
  ]) {
    const source = join(import.meta.dir, "../../scripts", file)
    if (existsSync(source)) copyFileSync(source, join(root, "scripts", file))
  }
  cpSync(
    join(import.meta.dir, "../../scripts/test-source-snapshot"),
    join(root, "scripts/test-source-snapshot"),
    { recursive: true },
  )
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ scripts: { build: "bun scripts/build/build.ts" } }),
  )
  mkdirSync(join(root, "src/core/licence"), { recursive: true })
  writeFileSync(join(root, "src/core/licence/index.ts"), "// unlocked\n")
  mkdirSync(join(root, "scripts/build"), { recursive: true })
  writeFileSync(
    join(root, "scripts/build/entitled-home.ts"),
    'import { mkdirSync } from "node:fs"; mkdirSync(process.argv[2] + "/.qualitylayer")\n',
  )
  writeFileSync(join(root, "scripts/smoke-files.ts"), "export const SMOKE_FILES = []\n")
  writeFileSync(
    join(root, "scripts/test-tiers.ts"),
    "export const BUDGET_MINUTES={fast:1,full:1}; export const SLOW_FILE_SECONDS=10; export const SLOW={}\n",
  )
  writeFileSync(join(root, "src/ui/value.ts"), "captured fixture UI\n")
  writeFileSync(
    join(root, "src/server/ui-assets.ts"),
    'import css from "./ui/app.css.bundle" with { type: "file" }; export const UI_CSS_PATH=css;\n',
  )
  writeFileSync(
    join(root, "scripts/build/build.ts"),
    `import {mkdirSync} from "node:fs";
const binary=process.argv[process.argv.indexOf("--out")+1];
mkdirSync("src/server/ui",{recursive:true}); mkdirSync("dist",{recursive:true});
await Bun.write("src/server/ui/app.css.bundle",await Bun.file("src/ui/value.ts").text());
await Bun.write("dist/dev-trial-key.json",JSON.stringify({fixture:true}));
await Bun.write(binary,"isolated runner fixture, not a QL runtime");
`,
  )
  writeFileSync(
    join(root, "tests/server/generated.test.ts"),
    `import {expect,test} from "bun:test";
import {UI_CSS_PATH} from "../../src/server/ui-assets.ts";
test("generated CSS matches the copied fixture source",async()=>{
 expect(await Bun.file(UI_CSS_PATH).text()).toBe("captured fixture UI\\n");
 expect(UI_CSS_PATH).not.toContain(${JSON.stringify(join(root, "src/server/ui"))});
});
`,
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(root, "home"),
    TMPDIR: join(root, "tmp"),
    TMP: join(root, "tmp"),
    TEMP: join(root, "tmp"),
    QUALITYLAYER_TEST_WORKERS: "1",
  }
  for (const key of [
    "QUALITYLAYER_TEST_BINARY",
    "QUALITYLAYER_TEST_UI_ROOT",
    "QUALITYLAYER_TEST_UI_RECEIPT",
    "QUALITYLAYER_TEST_SOURCE_DIGEST",
    "QUALITYLAYER_TEST_TRIAL_KEY_FILE",
  ])
    delete env[key]
  try {
    const child = Bun.spawn(
      [process.execPath, "scripts/test.ts", "tests/server/generated.test.ts"],
      {
        cwd: root,
        env,
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(code, stdout + stderr).toBe(0)
    expect(existsSync(join(root, "src/server/ui"))).toBe(false)
    const recordPath = stdout.match(/^Run record: (.+)$/m)?.[1]
    if (!recordPath) throw new Error("fixture runner did not retain its receipt")
    const record = JSON.parse(readFileSync(recordPath, "utf8"))
    expect(record.generatedUi.sourceDigest).toBe(record.buildSource.digest)
    expect(record.generatedUi.files).toBe(1)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

const digest = (bytes: string) => createHash("sha256").update(bytes).digest("hex")
function fixture(routes = false) {
  const root = mkdtempSync(join(tmpdir(), "ql-private-ui-proof-"))
  const origin = join(root, "qualitylayer")
  const captured = join(root, "run/source/qualitylayer")
  for (const folder of [join(origin, "src/server"), join(captured, "src/server/ui")])
    mkdirSync(folder, { recursive: true })
  const module = 'import css from "./ui/app.css.bundle" with { type: "file" }; export {css};\n'
  const importer = join(origin, "src/server/ui-assets.ts")
  writeFileSync(importer, module)
  writeFileSync(join(captured, "src/server/ui-assets.ts"), module)
  const asset = join(captured, "src/server/ui/app.css.bundle")
  writeFileSync(asset, "private generated CSS")
  if (routes) {
    writeFileSync(join(origin, "src/server/serve-stream.ts"), "")
    writeFileSync(
      join(captured, "src/server/ui/route-chunks.generated.js"),
      'import route from "./route-0.js.bundle" with {type:"file"};',
    )
    writeFileSync(join(captured, "src/server/ui/route-0.js.bundle"), "private module")
  }
  const receipt = join(root, "run/generated-ui.json")
  const proof = writeTestUiReceipt(
    {
      origin,
      packageRoot: captured,
      info: { digest: digest(module) },
      entries: new Map([["qualitylayer/src/server/ui-assets.ts", { sha256: digest(module) }]]),
    },
    receipt,
  )
  if (!proof) throw new Error("fixture source module was not captured")
  const env = {
    QUALITYLAYER_TEST_UI_ROOT: proof.uiRoot,
    QUALITYLAYER_TEST_UI_RECEIPT: receipt,
    QUALITYLAYER_TEST_SOURCE_DIGEST: proof.sourceDigest,
  }
  return {
    root,
    origin,
    captured,
    importer,
    asset,
    receipt,
    proof,
    env,
    close: () => rmSync(root, { recursive: true, force: true }),
  }
}

test("the exact importer resolves proved private bytes and leaves other modules alone", () => {
  const f = fixture()
  try {
    const resolve = testUiResolver(f.origin, f.env)
    const target = resolve("./ui/app.css.bundle", f.importer)?.path
    expect(target).toBe(realpathSync(f.asset))
    expect(resolve(target as string, f.importer)).toBeUndefined()
    const other = join(f.origin, "other.ts")
    writeFileSync(other, "")
    expect(resolve("./ui/app.css.bundle", other)).toBeUndefined()
    expect(() => resolve("./ui/../app.css.bundle", f.importer)).toThrow("Unexpected")
    expect(() => resolve("./ui/missing.bundle", f.importer)).toThrow("absent from its receipt")
  } finally {
    f.close()
  }
})

test("an environment-only root, wrong source digest and live-root alias cannot bless assets", () => {
  const f = fixture()
  try {
    expect(() =>
      testUiResolver(f.origin, { QUALITYLAYER_TEST_UI_ROOT: f.proof.uiRoot })(
        "./ui/app.css.bundle",
        f.importer,
      ),
    ).toThrow("private build receipt")
    expect(() =>
      testUiResolver(f.origin, { ...f.env, QUALITYLAYER_TEST_SOURCE_DIGEST: "0".repeat(64) }),
    ).toThrow("does not match")
    expect(() =>
      testUiResolver(f.origin, {
        ...f.env,
        QUALITYLAYER_TEST_UI_ROOT: join(f.origin, "src/server/ui"),
      }),
    ).toThrow("mismatched root")
    const unsafe = { ...f.proof, sourceRoot: f.origin, uiRoot: join(f.origin, "src/server/ui") }
    writeFileSync(f.receipt, JSON.stringify(unsafe))
    expect(() =>
      testUiResolver(f.origin, { ...f.env, QUALITYLAYER_TEST_UI_ROOT: unsafe.uiRoot }),
    ).toThrow("unsafe")
  } finally {
    f.close()
  }
})

test("changed private assets and changed source import definitions are refused", () => {
  const f = fixture()
  try {
    const resolve = testUiResolver(f.origin, f.env)
    writeFileSync(f.asset, "stale or foreign CSS")
    expect(() => resolve("./ui/app.css.bundle", f.importer)).toThrow("changed since its build")
    writeFileSync(f.importer, `${readFileSync(f.importer, "utf8")}// changed\n`)
    expect(() => testUiResolver(f.origin, f.env)).toThrow("no longer matches")
  } finally {
    f.close()
  }
})

test("missing and oversized generated files fail before a live-output fallback", () => {
  const f = fixture()
  try {
    const resolve = testUiResolver(f.origin, f.env)
    truncateSync(f.asset, 64 * 1024 * 1024 + 1)
    expect(() => resolve("./ui/app.css.bundle", f.importer)).toThrow("oversized")
    rmSync(f.asset)
    expect(() => resolve("./ui/app.css.bundle", f.importer)).toThrow()
  } finally {
    f.close()
  }
})

test.skipIf(process.platform === "win32")(
  "a generated file cannot redirect through a symlink",
  () => {
    const f = fixture()
    try {
      const resolve = testUiResolver(f.origin, f.env)
      const elsewhere = join(f.root, "unrelated.bundle")
      writeFileSync(elsewhere, "private generated CSS")
      rmSync(f.asset)
      symlinkSync(elsewhere, f.asset)
      expect(() => resolve("./ui/app.css.bundle", f.importer)).toThrow("Unsafe")
    } finally {
      f.close()
    }
  },
)

test("the server gets only its captured route map and verified chunks on a clean checkout", () => {
  const f = fixture(true)
  try {
    const resolve = testUiResolver(f.origin, f.env)
    const server = join(f.origin, "src/server/serve-stream.ts")
    const path = "./ui/route-chunks.generated.js"
    const index = resolve(path, server)?.path
    if (!index) throw Error("No private route map")
    expect(index).toBe(join(f.proof.uiRoot, "route-chunks.generated.js"))
    const module = join(f.proof.uiRoot, "route-0.js.bundle")
    expect(resolve("./route-0.js.bundle", index)?.path).toBe(module)
    expect(() => resolve("./app.css.bundle", index)).toThrow("Unexpected route")
    expect(() => resolve("./route-7.js.bundle", index)).toThrow("absent")
    writeFileSync(module, "changed")
    expect(() => resolve("./route-0.js.bundle", index)).toThrow("changed")
    writeFileSync(index, "changed")
    expect(() => resolve(path, server)).toThrow("changed")
  } finally {
    f.close()
  }
})
