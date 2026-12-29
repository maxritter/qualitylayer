// A command run by an agent in a Claude Code chat whose own record holds what the person typed there:
// commands that carry `--asked` accept only words found in it.

import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { claudeTranscript } from "./pickerTranscript.ts"
import { underItsAgent } from "./processesAbove.ts"

/** The chat's id: a walk of the same agent sets it as its CLAUDE_CODE_SESSION_ID. */
export const SESSION = "5a1f0c52-8d1e-4c55-9d57-2f2b6c1d7e10"

/** The context of an agent in `cwd` whose person typed `messages`; none leaves no record at all. */
export async function agentChat(
  root: string,
  cwd: string,
  messages: string[],
  env: Record<string, string> = {},
): Promise<Ctx> {
  const home = join(root, "home")
  if (messages.length > 0) {
    const file = claudeTranscript(home, cwd, SESSION)
    await mkdir(dirname(file), { recursive: true })
    const rows = messages.map((content) =>
      JSON.stringify({
        type: "user",
        sessionId: SESSION,
        timestamp: new Date().toISOString(),
        message: { role: "user", content },
      }),
    )
    await writeFile(file, `${rows.join("\n")}\n`)
  }
  const ctx = realCtx({
    cwd,
    env: {
      HOME: home,
      QUALITYLAYER_HOME: join(home, ".qualitylayer"),
      PATH: process.env.PATH ?? "",
      QUALITYLAYER_CHROME: "none",
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_NO_BROWSER: "1",
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: SESSION,
      ...env,
    },
  })
  return underItsAgent(ctx)
}
