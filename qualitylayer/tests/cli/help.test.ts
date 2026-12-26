// `--help` after a command prints that command's usage and runs nothing:
// `qualitylayer install --help` once installed for real.

import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ARTIFACT_FULL_USAGE, artifactCmd } from "../../src/cli/commands/artifact.ts"
import { WORKSPACE_USAGE } from "../../src/cli/commands/artifact-shared.ts"
import { commands, run } from "../../src/main.ts"
import { admitted } from "../helpers/admission.ts"
import { memCtx } from "../helpers/memCtx.ts"

const printed: string[] = []
const log = spyOn(console, "log").mockImplementation((...parts: unknown[]) => {
  printed.push(parts.join(" "))
})

afterEach(() => {
  printed.length = 0
})

describe("help after a command", () => {
  for (const command of ["install", "update", "uninstall", "serve", "gate"]) {
    test(`${command} --help prints its usage and never runs the command`, async () => {
      const handler = commands[command]
      let ran = false
      commands[command] = async () => {
        ran = true
        return { ok: true, data: {} }
      }
      try {
        const code = await run([command, "--help"], admitted(memCtx().ctx))
        expect(code).toBe(0)
        expect(ran).toBe(false)
        expect(printed.join("\n")).toStartWith("usage:\n")
        expect(printed.join("\n")).toMatch(new RegExp(`(qualitylayer|·) ${command}\\b`))
      } finally {
        if (handler !== undefined) commands[command] = handler
      }
    })
  }

  test("help is one short page for a person; help all lists every command", async () => {
    const shown = async (...args: string[]) => {
      printed.length = 0
      expect(await run(args, admitted(memCtx().ctx))).toBe(0)
      return printed.join("\n")
    }
    const page = await shown("help")
    expect(page).toBe(
      [
        "Start here",
        "  qualitylayer app                  open the App",
        '  qualitylayer task start "<idea>"  start a task',
        "  qualitylayer tasks                see your tasks",
        "  qualitylayer doctor               check that all is well",
        "  qualitylayer licence status       see your licence",
        "",
        "All commands, also the agents' ones: qualitylayer help all",
      ].join("\n"),
    )
    expect(await shown("--help")).toBe(page)
    const all = await shown("help", "all")
    expect(all).toContain("  qualitylayer brief [plan | implement | verify]")
    expect(await shown("--help", "all")).toBe(all)
    expect(await shown("help", "gate")).toBe(await shown("gate", "--help"))
  })

  for (const args of [
    ["help", "all"],
    ["quality", "--help"],
    ["quality", "scan", "--help"],
  ]) {
    test(`${args.join(" ")} advertises the security scan and its scope`, async () => {
      expect(await run(args, admitted(memCtx().ctx))).toBe(0)
      const line = printed
        .join("\n")
        .split("\n")
        .find((entry) => entry.includes("qualitylayer quality scan "))
      expect(line).toContain("--since <rev>")
      for (const flag of ["--secrets", "--dependencies", "--workflows", "--code", "--local"])
        expect(line).toContain(flag)
    })
  }

  test("-h works too, except where a problem text can contain it", async () => {
    expect(await run(["serve", "-h"], admitted(memCtx().ctx))).toBe(0)
    expect(printed.join("\n")).toContain("qualitylayer serve")
    printed.length = 0
    const handler = commands.find
    let query = ""
    commands.find = async (_ctx, args) => {
      query = args.join(" ")
      return { ok: true, data: {} }
    }
    try {
      await run(["find", "-h"], admitted(memCtx().ctx))
      expect(query).toBe("-h")
    } finally {
      if (handler !== undefined) commands.find = handler
    }
  })

  test("artifact <sub> --help prints only that subcommand's usage; artifact --help the whole", async () => {
    expect(await run(["artifact", "shot", "--help"], admitted(memCtx().ctx))).toBe(0)
    const shot = printed.join("\n")
    expect(shot).toStartWith("usage:\n")
    expect(shot).toContain("qualitylayer artifact shot <name>")
    for (const flag of [
      "--page",
      "--query",
      "--width",
      "--theme",
      "--matrix",
      "--section",
      "--out",
    ])
      expect(shot).toContain(flag)
    expect(shot).not.toContain("qualitylayer next")
    expect(shot).not.toContain("artifact check")
    printed.length = 0
    expect(await run(["artifact", "check", "-h"], admitted(memCtx().ctx))).toBe(0)
    expect(printed.join("\n")).toContain("artifact check <name>")
    expect(printed.join("\n")).not.toContain("artifact shot")
    printed.length = 0
    expect(await run(["artifact", "--help"], admitted(memCtx().ctx))).toBe(0)
    const whole = printed.join("\n")
    expect(whole).toBe(`usage:\n  ${ARTIFACT_FULL_USAGE}`)
    for (const part of [
      "artifact guide",
      "artifact check <name> [--project] [--task <slug>] [--page <page>] [--render]",
      "artifact shot <name> [--page <page>]",
      "[--matrix]",
      "artifact inspect <name>",
      "artifact delete <name> [--project] [--task <slug>] [--page <page>] [--if-match <revision>]",
      "artifact restore <name> [--project",
      "folderRevision",
      "artifact comments <name>",
      "artifact push <name>",
      "artifact pull <name>",
      "artifact tokens <name>",
      "artifact library ",
      "artifact context",
    ])
      expect(whole).toContain(part)
    // bad_args prints the exact same usage from the same single source.
    const bad = await artifactCmd(memCtx().ctx, ["inspect"])
    expect(bad.ok).toBe(false)
    if (!bad.ok) {
      expect(bad.error.code).toBe("bad_args")
      expect(bad.error.message).toBe(whole)
    }
    // WORKSPACE_USAGE and ql-artifact/SKILL.md agree that --if-match is optional for artifact delete.
    expect(WORKSPACE_USAGE).toContain("[--if-match <revision>]")
    expect(WORKSPACE_USAGE).not.toContain("artifact delete <name> --if-match")
    const skill = readFileSync(
      join(import.meta.dir, "../../src/skills/ql-artifact/SKILL.md"),
      "utf8",
    )
    expect(skill).toContain("artifact delete <name> [--project]")
    expect(skill).toContain("no `--if-match` required")
  })

  test("an unknown command with --help shows the whole usage and fails", async () => {
    expect(await run(["nonsense", "--help"], admitted(memCtx().ctx))).toBe(1)
    expect(printed.join("\n")).toContain("the planning-first harness")
    const said = spyOn(process.stdout, "write").mockImplementation(() => true)
    try {
      expect(await run(["tsk"], admitted(memCtx().ctx))).toBe(1)
      expect(said.mock.calls.join("\n")).toContain("See them all: qualitylayer help")
    } finally {
      said.mockRestore()
    }
  })
})

describe("what help offers an agent", () => {
  test("tasks --help names --cost and --since and runs nothing", async () => {
    const handler = commands.tasks
    let ran = false
    commands.tasks = async () => {
      ran = true
      return { ok: true, data: {} }
    }
    try {
      expect(await run(["tasks", "--help"], admitted(memCtx().ctx))).toBe(0)
      expect(ran).toBe(false)
      const text = printed.join("\n")
      expect(text).toStartWith("usage:\n")
      for (const form of ["tasks --cost [--since <period>]", "complete", "pending"])
        expect(text).toContain(form)
    } finally {
      if (handler !== undefined) commands.tasks = handler
    }
  })

  test("task --help names task start with its type, title, plan and agent and runs nothing", async () => {
    const handler = commands.task
    let ran = false
    commands.task = async () => {
      ran = true
      return { ok: true, data: {} }
    }
    try {
      expect(await run(["task", "--help"], admitted(memCtx().ctx))).toBe(0)
      expect(ran).toBe(false)
      const text = printed.join("\n")
      expect(text).toStartWith("usage:\n")
      for (const form of [
        'task start "<request>"',
        "[--type feature|bug|chat]",
        "[--title <words>]",
        "[--plan [--agent <id>]",
        "planning",
      ])
        expect(text).toContain(form)
    } finally {
      if (handler !== undefined) commands.task = handler
    }
  })

  test("automations --help names add, set, remove, test, log, secret, list and events and runs nothing", async () => {
    const handler = commands.automations
    let ran = false
    commands.automations = async () => {
      ran = true
      return { ok: true, data: {} }
    }
    try {
      expect(await run(["automations", "--help"], admitted(memCtx().ctx))).toBe(0)
      expect(ran).toBe(false)
      const text = printed.join("\n")
      expect(text).toStartWith("usage:\n")
      for (const form of [
        "automations add --url <url>",
        "--events <names>",
        "--projects <names or ids>",
        "automations list",
        "automations events",
        "automations set <id>",
        "[--on | --off]",
        "automations remove <id>",
        "automations test <id>",
        "automations log [<id>]",
        "automations secret <id>",
      ])
        expect(text).toContain(form)
      expect(text).not.toContain("qualitylayer next")
    } finally {
      if (handler !== undefined) commands.automations = handler
    }
  })

  test("gate --help lists both decisions; approve only with the person's own words", async () => {
    expect(await run(["gate", "--help"], admitted(memCtx().ctx))).toBe(0)
    const text = printed.join("\n")
    expect(text).toContain('gate decide changes "<remark>"')
    expect(text).toContain('gate decide approve --asked "<their exact words>"')
    // Approve is never offered bare: an agent approves only what the person asked for in the chat.
    expect(text).not.toMatch(/decide approve(?! --asked)/)
  })

  test("the help lists the commands the build added, each on a line of its own", async () => {
    expect(await run(["help", "all"], admitted(memCtx().ctx))).toBe(0)
    const lines = printed.join("\n").split("\n")
    for (const form of ["qualitylayer build start", "qualitylayer build done"])
      expect(lines.some((line) => line.includes(form) && line.includes("("))).toBe(true)
  })

  test("task start --help lists the parser's own flags, factory and parameters included", async () => {
    expect(await run(["task", "start", "--help"], admitted(memCtx().ctx))).toBe(0)
    const line = printed
      .join("\n")
      .split("\n")
      .find((entry) => entry.includes("qualitylayer task start"))
    for (const flag of ["--factory <ref>", "--param <key>=<value>", "--gates", "--from-plan"])
      expect(line).toContain(flag)
    expect(line).toContain(
      "task start --from-plan <artifact|file.html|file.md|file.txt|-> [--title <words>]",
    )
  })

  test("factory help lists overlay and makes the template optional", async () => {
    expect(await run(["help", "all"], admitted(memCtx().ctx))).toBe(0)
    expect(printed.join("\n")).toContain(
      "init <name> [--template <blueprint>] [--extends | --mode overlay|custom|eject]",
    )
  })

  test("artifact comments --help offers only the task scope that still takes comments", async () => {
    expect(await run(["artifact", "comments", "--help"], admitted(memCtx().ctx))).toBe(0)
    const text = printed.join("\n")
    expect(text).toContain("artifact comments add <name> [--task <slug>]")
    expect(text).not.toContain("--project")
  })

  test("the general help names artifact shot --matrix, which artifact check points to", async () => {
    expect(await run(["help", "all"], admitted(memCtx().ctx))).toBe(0)
    const shot = printed
      .join("\n")
      .split("\n")
      .find((line) => line.includes("qualitylayer artifact shot <name>"))
    expect(shot).toContain("[--matrix]")
  })
})

afterAll(() => log.mockRestore())
