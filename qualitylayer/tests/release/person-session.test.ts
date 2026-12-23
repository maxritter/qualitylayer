import { expect, test } from "bun:test"
import { join } from "node:path"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

test("a missing isolated login records a failed result without launching the agent or browser", async () => {
  await ensureBuilt()
  const fixture = await tmpRepo()
  try {
    const report = join(fixture.root, "report")
    const child = Bun.spawn(
      ["bun", join(import.meta.dir, "person-session.ts"), "--agent", "codex", "--report", report],
      {
        env: {
          ...fixture.env,
          CODEX_HOME: join(fixture.home, "empty-codex"),
          QUALITYLAYER_PERSON_CODEX: process.execPath,
          CHROME_PATH: process.execPath,
        },
        cwd: join(import.meta.dir, "../.."),
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [stdout, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    expect(code).toBe(1)
    expect(stdout).not.toMatch(/Real codex PID|Headless browser PID|App server PID/)
    const result = await Bun.file(join(report, "results.json")).json()
    expect(result.result).toBe("fail")
    expect(result.checks).toContainEqual(
      expect.objectContaining({ name: "Scenario completed", passed: false }),
    )
  } finally {
    fixture.cleanup()
  }
})
