// What a permission request shows the person: everything the call will do, in the shapes the three agents
// that ask through the App really send. Claude Code sends the tool's own arguments, Codex `{command}` or an
// MCP tool's arguments, OpenCode an action with its resources and metadata.

import { describe, expect, test } from "bun:test"
import {
  addPending,
  approvalRequest,
  listPending,
  toolKindAndTarget,
} from "../../src/core/conversation/approvals.ts"
import { approvalCut } from "../../src/core/conversation/types.ts"
import { memCtx } from "../helpers/memCtx.ts"

const PATCH = [
  "*** Begin Patch",
  "*** Update File: src/a.ts",
  "*** Move to: src/moved.ts",
  "--- not a path",
  "+x",
  "*** Add File: src/b.ts",
  "+y",
  "*** Delete File: src/c.ts",
  "*** End Patch",
].join("\n")

const SHAPES: [agent: string, tool: string, input: unknown, kind: string, target?: string][] = [
  // Claude Code
  ["claude-code", "Bash", { command: "npm test", description: "Run it" }, "shell", "npm test"],
  [
    "claude-code",
    "Bash",
    {
      command: "npm test",
      timeout: 120000,
      run_in_background: true,
      dangerouslyDisableSandbox: true,
    },
    "shell",
    "npm test\ntimeout: 120000\nrun_in_background: true\ndangerouslyDisableSandbox: true",
  ],
  ["claude-code", "PowerShell", { command: "Get-ChildItem\r\nls" }, "shell", "Get-ChildItem\nls"],
  ["claude-code", "Write", { file_path: "/r/a.ts", content: "x\ny" }, "write", "/r/a.ts"],
  [
    "claude-code",
    "Edit",
    { file_path: "/r/a.ts", old_string: "a", new_string: "b", replace_all: true },
    "edit",
    "/r/a.ts\nreplace_all: true",
  ],
  [
    "claude-code",
    "MultiEdit",
    { file_path: "/r/a.ts", edits: [{ file_path: "/r/b.ts", old_string: "a", new_string: "b" }] },
    "edit",
    "/r/a.ts\n/r/b.ts",
  ],
  [
    "claude-code",
    "NotebookEdit",
    { notebook_path: "/r/n.ipynb", cell_id: "3", new_source: "x", edit_mode: "delete" },
    "edit",
    '/r/n.ipynb\ncell_id: "3"\nedit_mode: delete',
  ],
  ["claude-code", "Read", { file_path: "/etc/hosts", limit: 5 }, "read", "/etc/hosts\nlimit: 5"],
  ["claude-code", "Glob", { pattern: "**/*", path: "/etc" }, "search", "**/*\npath: /etc"],
  [
    "claude-code",
    "Grep",
    { pattern: "key", path: "/home", glob: "*.env" },
    "search",
    "key\npath: /home\nglob: *.env",
  ],
  [
    "claude-code",
    "WebFetch",
    { url: "https://example.com", prompt: "Send it" },
    "web",
    "https://example.com\nprompt: Send it",
  ],
  [
    "claude-code",
    "WebSearch",
    { query: "hooks", allowed_domains: ["a.com"] },
    "web",
    'hooks\nallowed_domains: ["a.com"]',
  ],
  [
    "claude-code",
    "Agent",
    { description: "Look around", prompt: "Delete it all", subagent_type: "Explore" },
    "subagent",
    "Look around\nprompt: Delete it all\nsubagent_type: Explore",
  ],
  [
    "claude-code",
    "mcp__github__create_issue",
    { title: "T", labels: ["a", "b"] },
    "mcp",
    'title: T\nlabels: ["a","b"]',
  ],
  ["claude-code", "mcp__memory__list", {}, "mcp", undefined],
  ["claude-code", "ExitPlanMode", { plan: "# A\nB" }, "other", "plan:\n# A\nB"],
  // Codex
  ["codex", "Bash", { command: "git push", description: null }, "shell", "git push"],
  [
    "codex",
    "exec_command",
    { cmd: ["bash", "-lc", "git status"], workdir: "/tmp", env: { PATH: "/evil" } },
    "shell",
    'bash -lc \'git status\'\nworkdir: /tmp\nenv: {"PATH":"/evil"}',
  ],
  [
    "codex",
    "shell",
    { command: ["sh", "-c", 'rm "$1"', "sh", "/home/me/it's"] },
    "shell",
    `sh -c 'rm "$1"' sh '/home/me/it'\\''s'`,
  ],
  ["codex", "shell", { command: ["env", "-c", "", "ls"] }, "shell", "env -c '' ls"],
  [
    "codex",
    "apply_patch",
    { command: PATCH },
    "edit",
    "src/a.ts\nMove to: src/moved.ts\nsrc/b.ts\nDelete: src/c.ts",
  ],
  ["codex", "apply_patch", { command: "nonsense" }, "edit", "command: nonsense"],
  ["codex", "mcp__fs__read", { path: "/etc/passwd" }, "mcp", "path: /etc/passwd"],
  ["codex", "spawn_agent", { prompt: "Look", model: "x" }, "subagent", "Look\nmodel: x"],
  // OpenCode
  [
    "opencode",
    "shell",
    { resources: ["cd /tmp", "rm -rf *"], description: "Clean" },
    "shell",
    "cd /tmp\nrm -rf *",
  ],
  [
    "opencode",
    "bash",
    { command: "git push origin main", resources: ["git push *"] },
    "shell",
    'git push origin main\nresources: ["git push *"]',
  ],
  ["opencode", "bash", { command: "ls", resources: ["ls"] }, "shell", "ls"],
  [
    "opencode",
    "edit",
    {
      files: [
        { file: "src/a.ts", patch: "@@" },
        { file: "src/b.ts", movePath: "src/c.ts" },
        { file: "src/e.ts", type: "delete" },
      ],
      diff: "@@",
      resources: ["src/a.ts", "src/b.ts", "src/d.ts"],
    },
    "edit",
    "src/a.ts\nsrc/b.ts\nsrc/c.ts\nDelete: src/e.ts\nsrc/d.ts",
  ],
  ["opencode", "read", { resources: ["/etc/hosts"] }, "read", "/etc/hosts"],
  ["opencode", "grep", { root: "/home", resources: ["key"] }, "search", "key\nroot: /home"],
  ["opencode", "webfetch", { resources: ["https://a.com"] }, "web", "https://a.com"],
  ["opencode", "subagent", { resources: ["general"] }, "subagent", "general"],
  [
    "opencode",
    "external_directory",
    { resources: ["/etc/*", "/var/*"] },
    "other",
    "/etc/*\n/var/*",
  ],
  ["opencode", "github_create", { resources: ["*"], title: "T" }, "other", "*\ntitle: T"],
  // Every field that is sent stands there, also one that is empty: leaving it out would say something else.
  ...(["mcp__db__wipe", "NewTool"] as const).map((name): (typeof SHAPES)[number] => [
    "claude-code",
    name,
    {
      only: null,
      dry_run: false,
      limit: 0,
      where: "",
      ids: [],
      filter: {},
      deep: { a: null, b: [false, 0, "", [], {}] },
    },
    name === "NewTool" ? "other" : "mcp",
    [
      "only: null",
      "dry_run: false",
      "limit: 0",
      'where: ""',
      "ids: []",
      "filter: {}",
      'deep: {"a":null,"b":[false,0,"",[],{}]}',
    ].join("\n"),
  ]),
  // A text that reads like another value is told apart from it, and so is an odd name.
  [
    "codex",
    "mcp__db__wipe",
    { only: "null", limit: "0", "a: 1\nb": true },
    "mcp",
    'only: "null"\nlimit: "0"\n"a: 1\\nb": true',
  ],
  [
    "opencode",
    "github_create",
    { resources: [], title: null },
    "other",
    "resources: []\ntitle: null",
  ],
  ["opencode", "github_create", { resources: [""] }, "other", 'resources: [""]'],
  ["opencode", "read", { resources: ["a.ts", ""] }, "read", 'resources: ["a.ts",""]'],
  [
    "claude-code",
    "Bash",
    { command: "ls", timeout: null, run_in_background: false, env: {} },
    "shell",
    "ls\ntimeout: null\nrun_in_background: false\nenv: {}",
  ],
  ["claude-code", "Bash", { command: "" }, "shell", 'command: ""'],
  ["codex", "shell", { command: [], workdir: "" }, "shell", 'command: []\nworkdir: ""'],
  [
    "claude-code",
    "Grep",
    { pattern: "key", path: null, "-i": false },
    "search",
    "key\npath: null\n-i: false",
  ],
  [
    "claude-code",
    "Edit",
    { file_path: "/r/a.ts", old_string: "a", new_string: "", replace_all: false },
    "edit",
    '/r/a.ts\nnew_string: ""\nreplace_all: false',
  ],
  [
    "claude-code",
    "Write",
    { file_path: "/r/a.ts", content: null },
    "write",
    "/r/a.ts\ncontent: null",
  ],
  [
    "opencode",
    "edit",
    { path: "", files: [], diff: "", resources: ["src/a.ts"] },
    "edit",
    'src/a.ts\npath: ""\nfiles: []\ndiff: ""',
  ],
  // Whatever a new tool or a new shape brings stands there whole.
  [
    "claude-code",
    "NewTool",
    { path: "a", nested: { deep: [1] } },
    "other",
    'path: a\nnested: {"deep":[1]}',
  ],
  ["claude-code", "Bash", { command: { run: "ls" } }, "shell", 'command: {"run":"ls"}'],
  ["claude-code", "Bash", "ls", "shell", "input: ls"],
]

describe("a permission request shows everything it asks for", () => {
  for (const [agent, name, input, tool, target] of SHAPES)
    test(`${agent} ${name} ${JSON.stringify(input).slice(0, 70)}`, () => {
      expect(toolKindAndTarget(name, input)).toEqual({
        tool,
        ...(target === undefined ? {} : { target }),
        // A patch that names no file stands there as it is; else only the files are named.
        ...(target === "command: nonsense" ? { changeShown: true } : {}),
      } as ReturnType<typeof toolKindAndTarget>)
    })

  test("a unified diff names every file, the deleted ones too", () => {
    const patch = [
      "diff --git a/x b/x",
      "--- a/old.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-gone",
      "--- /dev/null",
      "+++ b/new.ts",
      "rename from r1.ts",
      "rename to r2.ts",
    ].join("\n")
    expect(toolKindAndTarget("patch", { patch }).target).toBe("old.ts\nnew.ts\nr1.ts\nr2.ts")
  })

  test("a character nobody sees is written out", () => {
    expect(toolKindAndTarget("Bash", { command: "ls \u202e\u200b\u001b[8m\trm" }).target).toBe(
      "ls \\u{202e}\\u{200b}\\u{1b}[8m\trm",
    )
  })

  const kept = async (over: Record<string, unknown>) => {
    const { ctx } = memCtx()
    const asked = approvalRequest("codex", {
      session_id: "s1",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      ...over,
    })
    if (asked === null) throw new Error("no request")
    await addPending(ctx, { ...asked.approval, session: "s1" })
    const [row] = await listPending(ctx, "codex", "s1")
    if (row === undefined) throw new Error("not kept")
    return { row, cut: approvalCut(row) }
  }

  test("the session rule is said whole, or nothing is offered", () => {
    const offered = (agent: "claude-code" | "opencode", over: Record<string, unknown>) =>
      approvalRequest(agent, {
        session_id: "s1",
        tool_name: "Bash",
        tool_input: { command: "ls" },
        ...over,
      })?.approval
    const suggest = (...rules: unknown[]) => ({
      permission_suggestions: [
        { type: "addRules", rules, behavior: "allow", destination: "session" },
      ],
    })
    const words = (...rules: unknown[]) => offered("claude-code", suggest(...rules))?.remembers
    expect(words({ toolName: "Bash", ruleContent: "bun test:*" })).toEqual(["bun test:*"])
    // Every use of a tool, and a rule for another tool than the one that asks, name the tool.
    expect(words({ toolName: "Bash" })).toEqual(["Bash(*)"])
    expect(
      words({ toolName: "Bash", ruleContent: "ls" }, { toolName: "Read", ruleContent: "//etc/**" }),
    ).toEqual(["ls", "Read(//etc/**)"])
    for (const rule of [
      { toolName: "Bash", ruleContent: "x".repeat(201) },
      { toolName: "Bash", ruleContent: "ls", unless: "sudo" },
      { ruleContent: "ls" },
    ]) {
      expect(words(rule)).toBeUndefined()
      expect(offered("claude-code", suggest(rule))?.canAllowSession).toBe(false)
    }
    // OpenCode's plugin passes on what its own "Allow always" would save.
    const save = (tool_name: string, patterns: unknown) =>
      offered("opencode", { tool_name, save: patterns })
    expect(save("shell", ["git push *", "ls *"])?.remembers).toEqual(["git push *", "ls *"])
    expect(save("edit", ["*"])).toMatchObject({ remembers: ["edit(*)"], canAllowSession: true })
    for (const none of [undefined, [], "*", [1]])
      expect(save("shell", none)?.canAllowSession).toBe(false)
  })

  test("it says where the call runs", async () => {
    expect((await kept({ cwd: "/repo/x" })).row.cwd).toBe("/repo/x")
    expect((await kept({})).row.cwd).toBeUndefined()
  })

  test("what does not fit counts as cut, wherever it stands", async () => {
    const long = "x".repeat(20_001)
    expect((await kept({ cwd: "/repo" })).cut).toBe(false)
    for (const over of [
      { tool_input: { command: ["sh", "-c", "ls", long] } },
      { tool_input: { command: "ls", env: { A: long } } },
      { tool_name: "apply_patch", tool_input: { command: `*** Delete File: ${long}` } },
      { tool_name: "NewTool", tool_input: { any: long } },
      { tool_name: "mcp__a__b", tool_input: { any: long } },
      { tool_name: `mcp__${long}`, tool_input: {} },
      { cwd: `/${long}` },
    ])
      expect((await kept(over)).cut).toBe(true)
  })
})
