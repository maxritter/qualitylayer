import { afterEach, expect, test } from "bun:test"
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  BUILD_SOURCE_LIMITS,
  BuildSourceProblem,
  captureBuildSource,
  captureSettledBuildSource,
  observeBuildSource,
} from "../../scripts/test-source-snapshot.ts"

const folders: string[] = []
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "ql-build-source-"))
  folders.push(root)
  const source = join(root, "checkout", "qualitylayer")
  await mkdir(join(source, "src", "memory-engine", "payloads"), { recursive: true })
  await mkdir(join(source, "scripts"))
  await mkdir(join(source, "scripts", "build"))
  await mkdir(join(source, "scripts", "public"))
  for (const path of ["build/protection.ts", "build/workflow.ts", "public/workflow-assets.ts"])
    await writeFile(join(source, "scripts", path), `// ${path} input\n`)
  await mkdir(join(source, "node_modules", "native-package"), { recursive: true })
  await mkdir(join(source, "src", "server", "ui"), { recursive: true })
  await writeFile(join(source, "src", "main.ts"), "export const version = 1\n")
  await writeFile(
    join(source, "src", "memory-engine", "payloads", "native.gz"),
    Buffer.from([0, 255, 13, 10]),
  )
  await writeFile(
    join(source, "node_modules", "native-package", "marker"),
    "borrowed native dependency",
  )
  await writeFile(join(source, "src", "server", "ui", "app.css.bundle"), "old shared CSS")
  await writeFile(join(source, "scripts", "build.ts"), "// build input\n")
  await writeFile(join(source, "scripts", "browser-static-assets.ts"), "// browser assets input\n")
  await writeFile(join(source, "scripts", "diffs-bundle.ts"), "// diff build input\n")
  await writeFile(join(source, "scripts", "fragment-css-data.ts"), "// CSS grammar build input\n")
  await writeFile(join(source, "package.json"), '{"name":"fixture"}\n')
  await writeFile(join(source, "bun.lock"), "fixture lock\n")
  await writeFile(join(source, "..", "CHANGELOG.md"), "# Fixture changelog\n")
  return { root, source, target: join(root, "snapshot") }
}
afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

test("settles once before compilation, discarding the unstable copy and retaining its scope", async () => {
  const f = await fixture()
  let captures = 0
  const attempts: unknown[] = []
  const snapshot = await captureSettledBuildSource(
    f.source,
    f.target,
    (row) => attempts.push(row),
    {
      capture: async (...args) => {
        const result = await captureBuildSource(...args)
        if (++captures === 1) await writeFile(join(f.source, "src", "main.ts"), "settled source\n")
        return result
      },
    },
  )
  expect(captures).toBe(2)
  expect(attempts).toMatchObject([
    { attempt: 1, code: "source_changed", paths: ["qualitylayer/src/main.ts"] },
  ])
  expect(await readFile(join(snapshot.packageRoot, "src", "main.ts"), "utf8")).toBe(
    "settled source\n",
  )
})

test("two unstable captures refuse without compiling and preserve both named scopes", async () => {
  const f = await fixture()
  let captures = 0
  const attempts: unknown[] = []
  await expect(
    captureSettledBuildSource(f.source, f.target, (row) => attempts.push(row), {
      capture: async (...args) => {
        await captureBuildSource(...args)
        throw new BuildSourceProblem(
          "source_changed",
          [`input-${++captures}`],
          `moving ${captures}`,
        )
      },
    }),
  ).rejects.toMatchObject({ code: "source_changed", paths: ["input-1", "input-2"] })
  expect(captures).toBe(2)
  expect(attempts).toHaveLength(2)
  expect(await Bun.file(join(f.target, "qualitylayer", "src", "main.ts")).exists()).toBe(false)
})

test("settling deadline, cancellation and non-transient source errors never get a second capture", async () => {
  for (const mode of ["deadline", "cancel", "unsafe"] as const) {
    const f = await fixture()
    let captures = 0
    await expect(
      captureSettledBuildSource(f.source, f.target, () => {}, {
        now: () => (captures === 0 ? 0 : 5_001),
        interrupted: () => mode === "cancel",
        capture: async () => {
          captures++
          throw new BuildSourceProblem(
            mode === "unsafe" ? "unsafe_source" : "source_changed",
            [mode],
            mode,
          )
        },
      }),
    ).rejects.toMatchObject({ code: mode === "unsafe" ? "unsafe_source" : "source_changed" })
    expect(captures).toBe(1)
  }
})

test("copies exact working source and native payload bytes without traversing dependencies or generated UI", async () => {
  const f = await fixture()
  const snapshot = await captureBuildSource(f.source, f.target)
  expect(await observeBuildSource(snapshot)).toEqual({ paths: [], total: 0 })
  expect(snapshot.info).toMatchObject({
    mode: "private-binary-build-source",
    tests: "live-source",
    dependencies: "borrowed-node-modules",
  })
  expect(snapshot.info.digest).toMatch(/^[a-f0-9]{64}$/)
  for (const path of ["build/protection.ts", "build/workflow.ts", "public/workflow-assets.ts"]) {
    expect(await readFile(join(snapshot.packageRoot, "scripts", path), "utf8")).toBe(
      `// ${path} input\n`,
    )
    expect(snapshot.info.scope).toContain(`qualitylayer/scripts/${path}`)
  }
  expect(await readFile(join(snapshot.packageRoot, "scripts", "diffs-bundle.ts"), "utf8")).toBe(
    "// diff build input\n",
  )
  expect(
    await readFile(join(snapshot.packageRoot, "scripts", "fragment-css-data.ts"), "utf8"),
  ).toBe("// CSS grammar build input\n")
  expect(snapshot.info.scope).toContain("qualitylayer/scripts/fragment-css-data.ts")
  expect(
    await readFile(join(snapshot.packageRoot, "scripts", "browser-static-assets.ts"), "utf8"),
  ).toBe("// browser assets input\n")
  expect(snapshot.info.scope).toContain("qualitylayer/scripts/browser-static-assets.ts")
  expect(
    await readFile(join(snapshot.packageRoot, "src", "memory-engine", "payloads", "native.gz")),
  ).toEqual(Buffer.from([0, 255, 13, 10]))
  expect(
    await readFile(join(snapshot.packageRoot, "node_modules", "native-package", "marker"), "utf8"),
  ).toBe("borrowed native dependency")
  await mkdir(join(snapshot.packageRoot, "src", "server", "ui"), { recursive: true })
  await writeFile(
    join(snapshot.packageRoot, "src", "server", "ui", "app.css.bundle"),
    "private generated CSS",
  )
  expect(await readFile(join(f.source, "src", "server", "ui", "app.css.bundle"), "utf8")).toBe(
    "old shared CSS",
  )
  await rm(f.target, { recursive: true })
  expect(await readFile(join(f.source, "node_modules", "native-package", "marker"), "utf8")).toBe(
    "borrowed native dependency",
  )
})

test("reports changed, added and deleted inputs before compilation while preserving the copied source", async () => {
  const f = await fixture()
  const snapshot = await captureBuildSource(f.source, f.target)
  await writeFile(join(f.source, "src", "main.ts"), "export const version = 2\n")
  await writeFile(join(f.source, "src", "added.ts"), "new input\n")
  await rm(join(f.source, "bun.lock"))
  expect(await observeBuildSource(snapshot)).toEqual({
    paths: ["qualitylayer/bun.lock", "qualitylayer/src/added.ts", "qualitylayer/src/main.ts"],
    total: 3,
  })
  expect(await readFile(join(snapshot.packageRoot, "src", "main.ts"), "utf8")).toBe(
    "export const version = 1\n",
  )
})

test("generated UI and borrowed dependency edits are explicitly outside the source digest", async () => {
  const f = await fixture()
  const snapshot = await captureBuildSource(f.source, f.target)
  await writeFile(join(f.source, "src", "server", "ui", "app.css.bundle"), "another run's output")
  await writeFile(
    join(f.source, "node_modules", "native-package", "marker"),
    "changed borrowed install",
  )
  expect(await observeBuildSource(snapshot)).toEqual({ paths: [], total: 0 })
})

test.skipIf(process.platform === "win32")(
  "refuses source links rather than capturing outside bytes",
  async () => {
    const f = await fixture()
    await writeFile(join(f.root, "private.txt"), "not a build input")
    await symlink(join(f.root, "private.txt"), join(f.source, "src", "linked.ts"))
    await expect(captureBuildSource(f.source, f.target)).rejects.toMatchObject({
      code: "unsafe_source",
      paths: ["qualitylayer/src/linked.ts"],
    })
  },
)

test("a file cap names the offending input without reading a giant file", async () => {
  const f = await fixture()
  const large = join(f.source, "src", "large.bin")
  await writeFile(large, "")
  await truncate(large, BUILD_SOURCE_LIMITS.fileBytes + 1)
  await expect(captureBuildSource(f.source, f.target)).rejects.toMatchObject({
    code: "source_limit",
    paths: ["qualitylayer/src/large.bin"],
  })
})

test("all generated signing state stays private and the existing key is copied without mutation", async () => {
  const f = await fixture()
  await mkdir(join(f.source, "dist"))
  await writeFile(join(f.source, "dist", "dev-trial-key.json"), '{"fixture":"original key"}')
  const snapshot = await captureBuildSource(f.source, f.target)
  expect(await readFile(join(snapshot.packageRoot, "dist", "dev-trial-key.json"), "utf8")).toBe(
    '{"fixture":"original key"}',
  )
  await writeFile(
    join(snapshot.packageRoot, "dist", "dev-trial-key.json"),
    '{"fixture":"private change"}',
  )
  expect(await readFile(join(f.source, "dist", "dev-trial-key.json"), "utf8")).toBe(
    '{"fixture":"original key"}',
  )
})

test("the real compiler executes captured bytes after the original input changes during build", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-native-build-source-"))
  folders.push(root)
  const source = join(root, "qualitylayer")
  const home = join(root, "home")
  await mkdir(home)
  for (const directory of ["scripts", "src/server/ui", "tests/core", "tmp"])
    await mkdir(join(source, directory), { recursive: true })
  for (const script of [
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
  ])
    await copyFile(
      script === "test.ts" && process.env.QUALITYLAYER_TEST_RUNNER_UNDER_TEST
        ? process.env.QUALITYLAYER_TEST_RUNNER_UNDER_TEST
        : join(import.meta.dir, "../../scripts", script),
      join(source, "scripts", script),
    )
  await cp(
    join(import.meta.dir, "../../scripts/test-source-snapshot"),
    join(source, "scripts/test-source-snapshot"),
    { recursive: true },
  )
  await mkdir(join(source, "src/core/licence"), { recursive: true })
  await writeFile(join(source, "src/core/licence/index.ts"), "// unlocked\n")
  await mkdir(join(source, "scripts/build"), { recursive: true })
  await writeFile(
    join(source, "scripts/build/entitled-home.ts"),
    'import { mkdirSync } from "node:fs"; mkdirSync(process.argv[2] + "/.qualitylayer")\n',
  )
  await writeFile(
    join(source, "scripts", "smoke-files.ts"),
    'export const SMOKE_FILES = ["tests/core/candidate.test.ts"]\n',
  )
  await writeFile(
    join(source, "scripts", "test-tiers.ts"),
    "export const SLOW = {}; export const SLOW_FILE_SECONDS = 30;\n",
  )
  await writeFile(
    join(source, "package.json"),
    '{"name":"source-fixture","scripts":{"build":"bun scripts/build/build.ts"}}\n',
  )
  const original = join(source, "src", "main.ts")
  await writeFile(original, 'console.log("captured source")\n')
  await writeFile(
    join(source, "src", "server", "ui-assets.ts"),
    'import css from "./ui/app.css.bundle" with { type: "text" }; export { css }\n',
  )
  await writeFile(join(source, "src", "server", "ui", "app.css.bundle"), "original shared CSS")
  await writeFile(
    join(source, "scripts", "browser-static-assets.ts"),
    'export const css = "private generated CSS"\n',
  )
  await writeFile(
    join(source, "scripts", "build", "build.ts"),
    `
import { mkdir } from "node:fs/promises";
import { css } from "../browser-static-assets.ts";
const at = process.argv.indexOf("--out");
if (at < 0) throw new Error("private output required");
await Bun.write(process.env.QL_ORIGINAL_SOURCE, 'console.log("changed live source")\\n');
await mkdir("src/server/ui", {recursive:true});
await Bun.write("src/server/ui/app.css.bundle", css);
const built = Bun.spawn([process.execPath, "build", "--compile", "src/main.ts", "--outfile", process.argv[at+1]], {stdout:"ignore",stderr:"inherit"});
process.exit(await built.exited);
`,
  )
  await writeFile(
    join(source, "tests", "core", "candidate.test.ts"),
    `
import { expect, test } from "bun:test";
test("the frozen candidate runs", async () => {
 const binary = process.env.QUALITYLAYER_TEST_BINARY;
 if (!binary) throw new Error("candidate missing");
 const child = Bun.spawn([binary], {stdout:"pipe",stderr:"pipe"});
 expect(await new Response(child.stdout).text()).toBe("captured source\\n");
 expect(await child.exited).toBe(0);
 const ui = process.env.QUALITYLAYER_TEST_UI_ROOT;
 if (!ui) throw new Error("private UI output missing");
 expect(await Bun.file(ui + "/app.css.bundle").text()).toBe("private generated CSS");
});
`,
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    QUALITYLAYER_HOME: join(home, ".qualitylayer"),
    XDG_CACHE_HOME: join(home, ".cache"),
    BUN_INSTALL_CACHE_DIR: join(home, ".bun", "cache"),
    TMPDIR: join(source, "tmp"),
    TMP: join(source, "tmp"),
    TEMP: join(source, "tmp"),
    QUALITYLAYER_TEST_WORKERS: "1",
    QUALITYLAYER_TEST_RETRIES: "0",
    QL_ORIGINAL_SOURCE: original,
  }
  delete env.QUALITYLAYER_TEST_BINARY
  delete env.QUALITYLAYER_TEST_UI_ROOT
  delete env.QUALITYLAYER_TEST_TRIAL_KEY_FILE
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key]
  const child = Bun.spawn(
    [process.execPath, join(source, "scripts", "test.ts"), "tests/core/candidate.test.ts"],
    { cwd: source, env, stdout: "pipe", stderr: "pipe" },
  )
  const [out, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  expect(code, `${out}\n${errors}`).toBe(0)
  expect(out).toContain("original build inputs moved after-build")
  expect(await readFile(join(source, "src", "server", "ui", "app.css.bundle"), "utf8")).toBe(
    "original shared CSS",
  )
  const receipt = /Outcomes: (.+)/.exec(out)?.[1]
  expect(receipt).toBeDefined()
  const saved = JSON.parse(await readFile(String(receipt), "utf8"))
  expect(saved.state).toBe("passed")
  expect(saved.buildSource).toMatchObject({
    mode: "private-binary-build-source",
    tests: "live-source",
  })
  expect(saved.buildSource.scope).toContain("qualitylayer/scripts/browser-static-assets.ts")
  expect(saved.runtime.sha256).toMatch(/^[a-f0-9]{64}$/)
  const supplied = join(root, process.platform === "win32" ? "provided.exe" : "provided")
  await writeFile(original, 'console.log("provided runtime")\n')
  const compiler = Bun.spawn(
    [process.execPath, "build", "--compile", original, "--outfile", supplied],
    { env, stdout: "pipe", stderr: "pipe" },
  )
  const [, compilerError, compilerCode] = await Promise.all([
    new Response(compiler.stdout).text(),
    new Response(compiler.stderr).text(),
    compiler.exited,
  ])
  expect(compilerCode, compilerError).toBe(0)
  const expectedHash = new Bun.CryptoHasher("sha256").update(await readFile(supplied)).digest("hex")
  const suppliedKey = join(root, "provided-key.json")
  await writeFile(suppliedKey, '{"private":"supplied key"}')
  await writeFile(
    join(source, "tests", "core", "candidate.test.ts"),
    `
import {expect,test} from "bun:test";
import {unlink,readFile} from "node:fs/promises";
test("a pruned supplied runtime remains executable",async()=>{
 await unlink(${JSON.stringify(supplied)});
 await unlink(${JSON.stringify(suppliedKey)});
 const binary=process.env.QUALITYLAYER_TEST_BINARY;
 expect(binary).not.toBe(${JSON.stringify(supplied)});
 const child=Bun.spawn([binary],{stdout:"pipe",stderr:"pipe"});
 expect(await new Response(child.stdout).text()).toBe("provided runtime\\n");
 expect(await child.exited).toBe(0);
 expect(await readFile(process.env.QUALITYLAYER_TEST_TRIAL_KEY_FILE,"utf8")).toBe('{"private":"supplied key"}');
});
`,
  )
  const reused = Bun.spawn(
    [process.execPath, join(source, "scripts", "test.ts"), "tests/core/candidate.test.ts"],
    {
      cwd: source,
      env: {
        ...env,
        QUALITYLAYER_TEST_BINARY: supplied,
        QUALITYLAYER_TEST_TRIAL_KEY_FILE: suppliedKey,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [reuseOut, reuseError, reuseCode] = await Promise.all([
    new Response(reused.stdout).text(),
    new Response(reused.stderr).text(),
    reused.exited,
  ])
  expect(reuseCode, `${reuseOut}\n${reuseError}`).toBe(0)
  const reusedReceipt = /Outcomes: (.+)/.exec(reuseOut)?.[1]
  const reusedSaved = JSON.parse(await readFile(String(reusedReceipt), "utf8"))
  expect(reusedSaved.buildSource).toMatchObject({ mode: "provided-runtime", tests: "live-source" })
  expect(reusedSaved.runtime.sha256).toBe(expectedHash)
})
