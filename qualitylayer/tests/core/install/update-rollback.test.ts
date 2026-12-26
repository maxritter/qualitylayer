// `qualitylayer update` keeps the working binary until the new one has set up its skills and
// hooks: a new binary whose refresh fails is replaced by the one that ran before, so the manifest,
// skills and hooks never sit behind a different executable (Codex review, 9 Nov 2026).

import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assetName } from "../../../src/core/install/download.ts"
import { install, update } from "../../../src/core/install/install.ts"
import { agentEntry } from "../../../src/core/install/where.ts"
import { realCtx } from "../../../src/ctx.ts"
import { makeSigner, sumsOf } from "../../helpers/releaseSigning.ts"

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

test.skipIf(process.platform === "win32")(
  "a new binary whose refresh fails is rolled back to the one that ran before",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-update-rollback-"))
    roots.push(root)
    const home = join(root, "home")
    mkdirSync(home)
    const signer = makeSigner()
    const asset = assetName() as string
    // The new release's binary cannot set itself up.
    const failing = new TextEncoder().encode(
      "#!/bin/sh\necho 'cannot write the skills' >&2\nexit 1\n",
    )
    const sums = sumsOf({ [asset]: failing }, "99.0.0")
    const files: Record<string, Uint8Array | string> = {
      [asset]: failing,
      SHA256SUMS: sums,
      "SHA256SUMS.sig": signer.sign(sums),
    }
    const ctx = realCtx({
      env: {
        HOME: home,
        USERPROFILE: home,
        QUALITYLAYER_HOME: join(home, ".qualitylayer"),
        CODEX_HOME: join(home, ".codex"),
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        PI_CODING_AGENT_DIR: join(home, ".pi", "agent"),
        OPENCODE_CONFIG_DIR: join(home, ".config", "opencode"),
        XDG_CONFIG_HOME: join(home, ".config"),
        PATH: join(root, "empty-path"),
        QUALITYLAYER_RELEASE_BASE: "https://mirror.test/releases",
        QUALITYLAYER_RELEASE_SIGNER: signer.publicKey,
      },
      cwd: home,
    })
    ctx.http.fetch = async (url: string | URL | Request) => {
      const name = String(url).replace("https://mirror.test/releases/download/v99.0.0/", "")
      const body = files[name]
      if (body === undefined)
        return new Response("[]", { status: name.includes("api") ? 200 : 404 })
      return new Response(typeof body === "string" ? body : new Blob([new Uint8Array(body)]))
    }
    const source = join(root, "source-binary")
    writeFileSync(source, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const installed = await install(ctx, { source })
    expect(installed.ok).toBe(true)
    const binary = agentEntry(ctx)
    const before = readFileSync(binary)

    const result = await update(ctx, { version: "99.0.0" })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.message).toContain("was kept")
    expect(readFileSync(binary).equals(before)).toBe(true)
  },
)

test.skipIf(process.platform === "win32")(
  "an App install whose App is gone says so instead of reporting a silent success",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-update-app-gone-"))
    roots.push(root)
    const home = join(root, "home")
    mkdirSync(home)
    const app = join(root, "App")
    mkdirSync(app)
    for (const name of ["qualitylayer-cli", "qualitylayer-launcher", "QualityLayer"])
      writeFileSync(join(app, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const ctx = realCtx({
      env: {
        HOME: home,
        USERPROFILE: home,
        QUALITYLAYER_HOME: join(home, ".qualitylayer"),
        CODEX_HOME: join(home, ".codex"),
        CLAUDE_CONFIG_DIR: join(home, ".claude"),
        PI_CODING_AGENT_DIR: join(home, ".pi", "agent"),
        OPENCODE_CONFIG_DIR: join(home, ".config", "opencode"),
        XDG_CONFIG_HOME: join(home, ".config"),
        PATH: join(root, "empty-path"),
      },
      cwd: home,
    })
    ctx.http.fetch = async () => {
      throw new Error("no network in this fixture")
    }
    const installed = await install(ctx, {
      source: join(app, "qualitylayer-cli"),
      app: { folder: app },
    })
    expect(installed.ok).toBe(true)
    rmSync(app, { recursive: true, force: true })
    const result = await update(ctx, {})
    expect(result.ok).toBe(false)
    expect(!result.ok && result.error.message).toContain("no longer at")
  },
)
