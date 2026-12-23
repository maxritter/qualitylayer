import { afterEach, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openAntigravityLogin, placeAntigravityIntegration } from "./antigravity-prompt.ts"
import { prepareExtraNativeProfile } from "./extra-native-profile.ts"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ql-agy-")))
  roots.push(root)
  const source = join(root, "source")
  const home = join(root, "home")
  const repo = join(root, "repo")
  const keychain = "Library/Keychains/login.keychain-db"
  const target = join(source, keychain)
  const link = join(home, keychain)
  const executable = join(root, "agy")
  const state = join(home, "state")
  for (const dir of [
    state,
    repo,
    join(source, "Library/Keychains"),
    join(source, ".gemini/config"),
  ])
    mkdirSync(dir, { recursive: true })
  writeFileSync(target, "untouched")
  writeFileSync(join(source, ".gemini/config/hooks.json"), "personal")
  writeFileSync(
    executable,
    `#!/bin/sh
[ "$*" = "login --status" ] && [ -L "$HOME/${keychain}" ] && [ "$QUALITYLAYER_HOME" = "$HOME/state" ]
`,
    { mode: 0o700 },
  )
  const env = { HOME: home, QUALITYLAYER_HOME: state }
  return { root, source, home, repo, target, link, executable, env }
}

test.skipIf(process.platform === "win32")(
  "only agy's status probe and turn see the login link, including on failure",
  () => {
    const { source, home, target, link, executable, env } = fixture()
    const run = () => {
      using _login = openAntigravityLogin(source, home, executable, env)
      expect(readlinkSync(link)).toBe(target)
      expect(existsSync(join(home, ".gemini"))).toBe(false)
      throw new Error("turn failed")
    }
    expect(run).toThrow("turn failed")
    expect(existsSync(link)).toBe(false)
    writeFileSync(executable, "#!/bin/sh\nexit 1\n")
    expect(run).toThrow("No prompt sent")
    expect(existsSync(link)).toBe(false)
    expect(readFileSync(target, "utf8")).toBe("untouched")
  },
)

test.skipIf(process.platform === "win32")(
  "process exit drops the link even in a retained profile",
  () => {
    const { source, home, link, executable, env } = fixture()
    const run = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `
    import {openAntigravityLogin} from "./antigravity-prompt.ts"
    import {existsSync} from "node:fs"
    process.once("exit",()=>{ if(existsSync(${JSON.stringify(link)})) process.exitCode = 42 })
    openAntigravityLogin(...${JSON.stringify([source, home, executable, env])})
    process.exit(0)
  `,
      ],
      { cwd: import.meta.dir, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
    )
    expect(run.exitCode).toBe(0)
    expect(existsSync(link)).toBe(false)
  },
)

test("login refuses foreign state, linked parents and a preexisting keychain", () => {
  const { source, home, target, link, executable, env } = fixture()
  const open = () => openAntigravityLogin(source, home, executable, env)
  expect(() =>
    openAntigravityLogin(source, home, executable, { ...env, QUALITYLAYER_HOME: source }),
  ).toThrow("disposable")
  symlinkSync(join(source, "Library"), join(home, "Library"))
  expect(open).toThrow("link")
  rmSync(join(home, "Library"))
  mkdirSync(join(home, "Library/Keychains"), { recursive: true })
  writeFileSync(link, "existing")
  expect(open).toThrow()
  expect(readFileSync(link, "utf8")).toBe("existing")
  expect(readFileSync(target, "utf8")).toBe("untouched")
})

test("the prompt profile keeps the candidate's integrations in the repository alone", async () => {
  const { source, home, repo, link, executable, env } = fixture()
  const config = join(home, ".gemini/config")
  const profile = await prepareExtraNativeProfile(
    {
      agent: "antigravity",
      agyPrompt: true,
      home,
      sourceHome: source,
      repo,
      binary: "/candidate",
      executable,
      env: {
        ...env,
        HOME: source,
        AGY_CLI_DISABLE_AUTO_UPDATE: "false",
        ANTIGRAVITY_APP_DATA_DIR: source,
        GEMINI_HOME: source,
      },
      permission: "fewer",
      minimumLifetimeMs: 60000,
    },
    {
      install: async (_agent, _binary, owned, installEnv) => {
        expect(owned).toBe(home)
        expect(installEnv.HOME).toBe(home)
        expect(existsSync(link)).toBe(false)
        mkdirSync(join(config, "skills/ql-workflow"), { recursive: true })
        mkdirSync(join(config, "global_workflows"))
        writeFileSync(join(config, "skills/ql-workflow/SKILL.md"), "skill")
        writeFileSync(join(config, "global_workflows/ql-workflow.md"), "workflow")
        writeFileSync(join(config, "hooks.json"), "candidate")
      },
      account: async () => {
        expect(existsSync(link)).toBe(process.platform === "darwin")
        return { state: "signed-in", checkedAt: 1, source: "test" }
      },
    },
  )
  expect(existsSync(link)).toBe(false)
  expect(profile.env.HOME).toBe(home)
  expect(profile.env.ANTIGRAVITY_APP_DATA_DIR).toBeUndefined()
  expect(profile.env.GEMINI_HOME).toBeUndefined()
  expect(profile.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true")
  const settings = JSON.parse(
    readFileSync(join(home, ".gemini/antigravity-cli/settings.json"), "utf8"),
  )
  expect(settings.trustedWorkspaces).toEqual([repo])
  expect(settings.permissions.allow).toEqual([`read_file(${process.execPath})`])
  if (process.platform === "darwin") {
    expect(!!profile.env.QUALITYLAYER_HARDWARE_UUID).toBe(true)
    {
      using _login = profile.openLogin?.()
      expect(existsSync(link)).toBe(true)
    }
    expect(existsSync(link)).toBe(false)
  }
  expect(profile.evidence).not.toHaveProperty("QUALITYLAYER_HARDWARE_UUID")
  placeAntigravityIntegration(home, repo)
  expect(readFileSync(join(repo, ".agents/hooks.json"), "utf8")).toBe("candidate")
  expect(existsSync(join(config, "hooks.json"))).toBe(false)
  expect(existsSync(join(repo, ".agents/skills/ql-workflow/SKILL.md"))).toBe(true)
  expect(existsSync(join(repo, ".agents/workflows/ql-workflow.md"))).toBe(true)
  expect(readFileSync(join(source, ".gemini/config/hooks.json"), "utf8")).toBe("personal")
})
