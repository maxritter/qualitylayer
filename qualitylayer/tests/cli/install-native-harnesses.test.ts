import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"

for (const mode of ["standalone", "app"] as const)
  test(`${mode} installer installs and refreshes all six skills for every initialized agent`, async () => {
    const fixture = await tmpRepo()
    const claude = join(fixture.home, ".claude")
    const codex = join(fixture.home, ".agents")
    const pi = join(fixture.home, ".pi", "agent")
    const opencode = join(fixture.home, ".config", "opencode")
    mkdirSync(claude, { recursive: true })
    mkdirSync(join(fixture.home, ".codex"), { recursive: true })
    mkdirSync(pi, { recursive: true })
    mkdirSync(opencode, { recursive: true })
    const settings = '{"defaultModel":"personal-model","pi-codex-fast":{"mode":"fast"}}\n'
    const config = '// Personal provider settings\n{"model":"provider/personal"}\n'
    const codexConfig = join(fixture.home, ".codex", "config.toml")
    const codexBefore = 'model = "personal-model"\n\n[features]\ngoals = true\n'
    writeFileSync(codexConfig, codexBefore)
    writeFileSync(join(pi, "settings.json"), settings)
    writeFileSync(join(opencode, "opencode.jsonc"), config)
    const integrations = [
      join(pi, "extensions", "qualitylayer", "index.ts"),
      join(opencode, "plugins", "qualitylayer", "index.ts"),
      join(opencode, "commands", "ql-workflow.md"),
    ]
    const names = ["ql-artifact", "ql-chat", "ql-manage", "ql-quality", "ql-workflow"]
    const roots = [claude, codex, pi, opencode]
    const personal = roots.map((root) => join(root, "skills", "personal", "SKILL.md"))
    personal.push(join(pi, "extensions", "personal.ts"), join(opencode, "plugins", "personal.ts"))
    for (const path of personal) {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, `Personal integration: ${path}\n`)
    }
    const skills = roots.flatMap((root) =>
      names.map((name) => join(root, "skills", name, "SKILL.md")),
    )
    const metadata = names.map((name) => join(codex, "skills", name, "agents", "openai.yaml"))
    const args = ["install", "--cli-only"]
    if (mode === "app") {
      args.pop()
      const app = join(fixture.root, "App")
      const suffix = process.platform === "win32" ? ".exe" : ""
      mkdirSync(app)
      for (const name of ["qualitylayer-cli", "qualitylayer-launcher"]) {
        const path = join(app, `${name}${suffix}`)
        copyFileSync(BINARY, path)
        chmodSync(path, 0o755)
      }
      args.push("--app", app)
    }
    try {
      const installed = await fixture.run(args, { cwd: fixture.home })
      expect(installed.code, installed.stderr + installed.stdout).toBe(0)
      expect(["failed", "unsupported"]).toContain(
        (installed.json.qualityTool as { status: string }).status,
      )
      expect(String(installed.json.message)).toContain("Code health is not ready")
      const manifestPath = join(fixture.home, ".qualitylayer", "manifest.json")
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
      expect(manifest.kind).toBe(mode)
      const installedPiSettings = readFileSync(join(pi, "settings.json"), "utf8")
      expect(JSON.parse(installedPiSettings)).toEqual({
        ...JSON.parse(settings),
        skills: ["ql-workflow", "ql-artifact", "ql-manage", "ql-quality", "ql-chat"].map(
          (name) => `-${join(codex, "skills", name, "SKILL.md")}`,
        ),
      })
      expect(Bun.TOML.parse(readFileSync(codexConfig, "utf8"))).toMatchObject({
        features: { goals: true, default_mode_request_user_input: true },
      })
      const settingsJournal = JSON.parse(
        readFileSync(join(fixture.home, ".qualitylayer", "agent-settings.json"), "utf8"),
      )
      expect(
        settingsJournal.applied.find(
          (item: { id: string }) => item.id === "codex:default-mode-questions",
        ),
      ).toMatchObject({ file: codexConfig, previous: null })
      const binary = String(installed.json.binary)
      const invocation =
        process.platform === "win32" ? `& '${binary.replaceAll("'", "''")}'` : binary
      const checkSkills = () => {
        for (const root of roots) {
          expect(readdirSync(join(root, "skills")).sort()).toEqual(["personal", ...names])
          for (const name of names) {
            const text = readFileSync(join(root, "skills", name, "SKILL.md"), "utf8")
            const source = readFileSync(
              join(import.meta.dir, "../../src/skills", name, "SKILL.md"),
              "utf8",
            )
              .replaceAll("{{QUALITYLAYER_BIN}}", invocation)
              .replace(`The binary: \`${invocation}\``, `The binary: \`${binary}\``)
            expect(text).toContain(`name: ${name}\n`)
            // Pi adds activation guidance; Windows adds a PowerShell preamble after frontmatter.
            const body = source.slice(source.indexOf("\n---\n") + 5)
            for (const part of body.split("\n## Activation")) expect(text).toContain(part)
            expect(text).not.toContain("{{QUALITYLAYER_BIN}}")
          }
        }
        for (const path of metadata)
          expect(readFileSync(path, "utf8")).toBe("policy:\n  allow_implicit_invocation: true\n")
      }
      checkSkills()
      for (const path of personal) {
        expect(readFileSync(path, "utf8")).toBe(`Personal integration: ${path}\n`)
        expect(manifest.entries.some((entry: { path: string }) => entry.path === path)).toBe(false)
      }
      for (const path of [...integrations, ...skills, ...metadata]) {
        expect(existsSync(path), path).toBe(true)
        expect(
          manifest.entries.some((entry: { path: string }) => entry.path === path),
          path,
        ).toBe(true)
        expect(readFileSync(path, "utf8")).not.toContain("{{QUALITYLAYER_BIN}}")
      }
      for (const path of integrations.filter((path) => path.endsWith("index.ts"))) {
        const text = readFileSync(path, "utf8")
        expect(text, path).toContain('import { spawn } from "node:child_process"')
        expect(text, path).toContain("export default")
        expect(text, path).toContain("ql_helper")
        expect(text, path).not.toContain("{{MEMORY_TOOLS}}")
        expect(() => new Bun.Transpiler({ loader: "ts" }).transformSync(text)).not.toThrow()
      }
      for (const file of skills)
        expect(readFileSync(file, "utf8")).not.toContain("disable-model-invocation: true")

      // Model an older install's owned texts, so refresh must replace them from this binary.
      for (const path of [...skills, ...metadata]) {
        const old = path.endsWith(".yaml") ? "policy: {}\n" : "old bundled skill\n"
        writeFileSync(path, old)
        manifest.entries.find((entry: { path: string }) => entry.path === path).sha256 = createHash(
          "sha256",
        )
          .update(old)
          .digest("hex")
      }
      writeFileSync(manifestPath, JSON.stringify(manifest))
      const refreshed = await fixture.run([...args, "--refresh"], { cwd: fixture.home })
      expect(refreshed.code, refreshed.stderr + refreshed.stdout).toBe(0)
      expect(["failed", "unsupported"]).toContain(
        (refreshed.json.qualityTool as { status: string }).status,
      )
      expect(String(refreshed.json.message)).toContain("Code health is not ready")
      checkSkills()
      for (const path of personal)
        expect(readFileSync(path, "utf8")).toBe(`Personal integration: ${path}\n`)
      expect(readFileSync(join(pi, "settings.json"), "utf8")).toBe(installedPiSettings)
      expect(readFileSync(join(opencode, "opencode.jsonc"), "utf8")).toBe(config)
      const removed = await fixture.run(["uninstall", "--yes"], { cwd: fixture.home })
      expect(removed.code, removed.stderr + removed.stdout).toBe(0)
      for (const path of [...integrations, ...skills, ...metadata])
        expect(existsSync(path), path).toBe(false)
      for (const path of personal)
        expect(readFileSync(path, "utf8")).toBe(`Personal integration: ${path}\n`)
      expect(readFileSync(join(pi, "settings.json"), "utf8")).toBe(settings)
      expect(readFileSync(join(opencode, "opencode.jsonc"), "utf8")).toBe(config)
      expect(readFileSync(codexConfig, "utf8")).toBe(codexBefore)
    } finally {
      fixture.cleanup()
    }
  })
