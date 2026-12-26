// Running a forge's own command line (`gh`, `bkt`).

export type ForgeKind = "github" | "bitbucket"

export type CommandRunner = (
  cwd: string,
  argv: readonly string[],
) => Promise<{ code: number; stdout: string; stderr: string } | null>

export async function defaultCommandRunner(
  cwd: string,
  argv: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string } | null> {
  try {
    const proc = Bun.spawn([...argv], {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const timer = setTimeout(() => proc.kill(9), 30000)
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited.finally(() => clearTimeout(timer)),
    ])
    return { code, stdout, stderr }
  } catch {
    return null
  }
}
