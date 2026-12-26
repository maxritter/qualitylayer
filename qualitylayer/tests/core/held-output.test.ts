// A program that a command leaves in a session of its own keeps the command's output open. Whoever
// runs the command answers all the same: at its limit, or once the command has ended.

import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { shellRunner } from "../../src/core/checks-runner.ts"
import { commandBytes } from "../../src/core/code-quality/setup-command.ts"
import { runBounded } from "../../src/core/factory-runtime/bounded-process.ts"
import { defaultCommandRunner } from "../../src/core/factory-runtime/forge-command.ts"
import { gitCall, gitEnv } from "../../src/core/run/turn-git.ts"
import { runProgram } from "../../src/core/run-program.ts"
import { endHolder, type Holder, leavesHolder } from "../helpers/leavesHolder.ts"

const dir = mkdtempSync(join(tmpdir(), "qualitylayer-held-output-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const env = { PATH: process.env.PATH ?? "", HOME: dir }
/** Long enough for the holder to be there; far shorter than the minute it holds the output. */
const LIMIT_MS = 4000

const cases: {
  name: string
  then: "exits" | "loops"
  run: (path: string) => Promise<unknown>
  answer: unknown
}[] = [
  {
    name: "a check",
    then: "loops",
    run: (path) =>
      shellRunner(`"${path}"`, dir, LIMIT_MS, { env, isolated: true, output: async () => {} }),
    answer: { exit: null, timedOut: true, output: "1.2.3\n" },
  },
  {
    name: "a check that ended",
    then: "exits",
    run: (path) =>
      shellRunner(`"${path}"`, dir, 60_000, { env, isolated: true, output: async () => {} }),
    answer: { exit: 0, output: "1.2.3\n", leftRunning: "running" },
  },
  {
    name: "a factory check",
    then: "loops",
    run: (path) => runBounded([path], { cwd: dir, env, timeoutMs: LIMIT_MS }),
    answer: { timedOut: true, stdout: "1.2.3\n" },
  },
  {
    name: "a factory check that ended",
    then: "exits",
    run: (path) => runBounded([path], { cwd: dir, env, timeoutMs: 60_000 }),
    answer: { timedOut: false, exitCode: 0, stdout: "1.2.3\n" },
  },
  {
    name: "a setup command",
    then: "loops",
    run: (path) => commandBytes(path, [], 1024, dir, env, LIMIT_MS).catch(String),
    answer: "Error: Qlty setup command exceeded its time budget",
  },
  {
    name: "a snapshot's git",
    then: "exits",
    run: (path) =>
      gitCall(dir, ["-c", `alias.hold=!"${path}"`, "hold"], gitEnv(), {
        until: Date.now() + LIMIT_MS,
      }),
    answer: "timeout",
  },
  {
    name: "a program past its limit",
    then: "loops",
    run: (path) => runProgram([path], { cwd: dir, env, timeoutMs: LIMIT_MS }),
    answer: { code: 143, stdout: "1.2.3\n" },
  },
  {
    name: "a forge command that ended",
    then: "exits",
    run: (path) => defaultCommandRunner(dir, [path]),
    answer: { code: 0, stdout: "1.2.3\n", stderr: "" },
  },
]

describe.skipIf(process.platform === "win32")("output held open by a program left behind", () => {
  for (const { name, then, run, answer } of cases)
    test.concurrent(`${name} answers`, async () => {
      const holder: Holder = leavesHolder(dir, name.replaceAll(/\W/g, "-"), then)
      try {
        const got = await run(holder.path)
        if (typeof answer === "string") expect(got).toBe(answer)
        else expect(got).toMatchObject(answer as object)
      } finally {
        endHolder(holder)
      }
    }, 30_000)
})
