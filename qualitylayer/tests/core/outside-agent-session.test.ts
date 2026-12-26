// Whether an agent runs `task start`, or a person or script does: a terminal's window number alone is
// nobody, and every supported agent is somebody whether or not its terminal has one.

import { describe, expect, test } from "bun:test"
import type { ParentProcess } from "../../src/core/agents/detect-process.ts"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { AGENT_CAPABILITIES } from "../../src/core/run/launch-spec.ts"
import { outsideAgentSession } from "../../src/core/task/binding.ts"

const PANES = {
  TMUX_PANE: "%1",
  WEZTERM_PANE: "1",
  KITTY_WINDOW_ID: "1",
  ITERM_SESSION_ID: "w0t0p0:1",
  TERM_SESSION_ID: "1",
  WT_SESSION: "1",
}
const shell: ParentProcess[] = [{ pid: 2, agent: null }]

const outside = (env: Record<string, string>, above: ParentProcess[] | null) =>
  outsideAgentSession({ env: { get: (name) => env[name] }, processesAbove: () => above })

describe("who runs the command", () => {
  test.each(Object.entries(PANES))("a person's terminal with %s is no agent", (name, value) => {
    expect(outside({ [name]: value }, shell)).toBe(true)
  })

  test.each([...NATIVE_AGENTS])("%s is an agent in every terminal", (agent) => {
    // The process alone tells: Grok, for one, names itself only to its hooks.
    const above = [...shell, { pid: 3, agent }]
    expect(outside({}, above)).toBe(false)
    expect(outside(PANES, above)).toBe(false)
    // Its own variable tells where a sandbox hides the processes.
    const [variable = ""] = AGENT_CAPABILITIES[agent].identityEnv
    expect(outside({ [variable]: "1" }, null)).toBe(false)
  })

  test.each(["QUALITYLAYER_SESSION", "CODEX_SESSION_ID"])(
    "a session named by %s is one",
    (name) => {
      expect(outside({ [name]: "s1" }, shell)).toBe(false)
    },
  )

  test("without a list of processes, the window number decides", () => {
    expect(outside(PANES, null)).toBe(false)
    expect(outside({}, null)).toBe(true)
  })
})
