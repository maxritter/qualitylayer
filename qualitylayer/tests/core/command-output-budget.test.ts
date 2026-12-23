import { expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { shellRunner } from "../../src/core/checks.ts"
import { CHECK_LOG_MAX_BYTES } from "../../src/core/home-caps.ts"
import { pidAlive } from "../../src/core/self.ts"
import { shellQuote } from "../../src/core/shell.ts"

/**
 * The runner awaits the stopped process group; init reaps a killed grandchild a moment later, and
 * on a loaded machine that moment can outlast the runner's return, so the zombie is given time.
 */
async function reaped(pid: number): Promise<boolean> {
  for (const deadline = Date.now() + 20_000; pidAlive(pid) && Date.now() < deadline; )
    await Bun.sleep(10)
  return !pidAlive(pid)
}

const quote = (value: string) =>
  process.platform === "win32" ? `"${value.replaceAll('"', '""')}"` : shellQuote(value)

test("a noisy real command returns bounded output and a failed stream reaps its child", async () => {
  const root = mkdtempSync(join(tmpdir(), "ql-command-budget-"))
  const script = join(root, "producer.js")
  const pid = join(root, "producer.pid")
  const stream = {
    env: { ...process.env, HOME: root, USERPROFILE: root },
    isolated: true,
    output: async (_text: string) => {},
  }
  try {
    writeFileSync(
      script,
      'process.stdout.write("line\\n".repeat(400000));process.stderr.write("last failure\\n")',
    )
    const result = await shellRunner(
      `${quote(process.execPath)} ${quote(script)}`,
      root,
      5000,
      stream,
    )
    expect(result.exit).toBe(0)
    expect(Buffer.byteLength(result.output)).toBeLessThanOrEqual(CHECK_LOG_MAX_BYTES)
    expect(result.output).toContain("trimmed")
    writeFileSync(
      script,
      `require("node:fs").writeFileSync(${JSON.stringify(pid)},String(process.pid));process.stdout.write("ready\\n");setInterval(()=>{},1000)`,
    )
    await expect(
      shellRunner(`${quote(process.execPath)} ${quote(script)}`, root, 5000, {
        ...stream,
        output: async () => {
          throw new Error("disk writer failed")
        },
      }),
    ).rejects.toThrow("disk writer failed")
    expect(await reaped(Number(readFileSync(pid, "utf8")))).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test.skipIf(process.platform === "win32")(
  "a failed stdout or stderr writer awaits descendant reaping without touching another process group",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ql-command-group-"))
    const script = join(root, "producer.js")
    const pid = join(root, "producer.pid")
    const other = Bun.spawn([process.execPath, "-e", "setInterval(()=>{},1000)"], {
      detached: true,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    try {
      for (const pipe of ["stdout", "stderr"]) {
        writeFileSync(
          script,
          `require("node:fs").writeFileSync(${JSON.stringify(pid)},String(process.pid));process.${pipe}.write("ready\\n");setInterval(()=>{},1000)`,
        )
        await expect(
          shellRunner(`${quote(process.execPath)} ${quote(script)} & wait`, root, 5000, {
            env: { ...process.env, HOME: root, USERPROFILE: root },
            isolated: true,
            output: async () => {
              throw new Error(`${pipe} writer failed`)
            },
          }),
        ).rejects.toThrow(`${pipe} writer failed`)
        expect(await reaped(Number(readFileSync(pid, "utf8")))).toBe(true)
        expect(pidAlive(other.pid)).toBe(true)
        expect(other.exitCode).toBeNull()
      }
    } finally {
      other.kill("SIGKILL")
      await other.exited
      rmSync(root, { recursive: true, force: true })
    }
  },
)
