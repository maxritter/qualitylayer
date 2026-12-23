import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("refresh migrates owned legacy skills for every agent and keeps custom edits outside discovery", async () => {
  const fixture = await tmpRepo()
  try {
    const home = realpathSync(fixture.home)
    const roots = [
      join(home, ".claude"),
      join(home, ".agents"),
      join(home, ".pi/agent"),
      join(home, ".config/opencode"),
    ]
    await mkdir(join(home, ".codex"), { recursive: true })
    for (const root of roots) await mkdir(root, { recursive: true })
    const install = await fixture.run(["install", "--refresh"], { cwd: fixture.home })
    expect(install.code, install.stdout + install.stderr).toBe(0)
    const manifestPath = join(home, ".qualitylayer/manifest.json")
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
    const legacy = [] as string[]
    for (const root of roots)
      for (const name of ["ql", "agent-peers"]) legacy.push(join(root, "skills", name, "SKILL.md"))
    legacy.push(join(roots[3] as string, "commands/ql.md"))
    for (const path of legacy) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, "old QualityLayer skill\n")
      manifest.entries.push({
        kind: "file",
        path,
        sha256: createHash("sha256").update("old QualityLayer skill\n").digest("hex"),
      })
      if (!manifest.dirs.includes(dirname(path))) manifest.dirs.push(dirname(path))
    }
    await writeFile(manifestPath, JSON.stringify(manifest))
    const modified = [legacy[0] as string, legacy.at(-1) as string]
    for (const path of modified) await writeFile(path, "My additions to the old integration\n")
    const unrelated = join(roots[0] as string, "skills/personal/SKILL.md")
    await mkdir(dirname(unrelated), { recursive: true })
    await writeFile(unrelated, "My separate skill\n")
    for (let run = 0; run < 2; run++) {
      const refreshed = await fixture.run(["install", "--refresh"], { cwd: fixture.home })
      expect(refreshed.code, refreshed.stdout + refreshed.stderr).toBe(0)
      for (const path of legacy) expect(existsSync(path), path).toBe(false)
      for (const root of roots)
        for (const name of ["ql-workflow", "ql-artifact", "ql-manage", "ql-quality", "ql-chat"])
          expect(existsSync(join(root, "skills", name, "SKILL.md"))).toBe(true)
      expect(readFileSync(unrelated, "utf8")).toBe("My separate skill\n")
    }
    for (const path of modified) {
      const backups = (await readdir(dirname(path))).filter((name) =>
        name.startsWith(`${path.split(/[\\/]/).at(-1)}.qualitylayer-backup-`),
      )
      expect(backups).toHaveLength(1)
      expect(readFileSync(join(dirname(path), backups[0] as string), "utf8")).toBe(
        "My additions to the old integration\n",
      )
    }
  } finally {
    fixture.cleanup()
  }
})
