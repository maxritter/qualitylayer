// Every object has a `constructor`: a name someone else chose must not find it in a lookup table.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { componentCmd } from "../../src/cli/commands/component.ts"
import { memoryCmd } from "../../src/cli/commands/memory.ts"
import { usageCmd } from "../../src/cli/commands/usage.ts"
import { describeClaudeTool } from "../../src/core/conversation/claude-describe.ts"
import { parseMarkers } from "../../src/core/docs/markers.ts"
import {
  getSchemaText,
  pinFactoryClosureForCheckout,
  readBuiltinBlueprintFiles,
  sha256Text,
  validateFactoryFiles,
} from "../../src/core/factory/index.ts"
import { formatRenderValue } from "../../src/core/factory/render-value.ts"
import { expandCommandTemplate } from "../../src/core/factory-runtime/check-command-line.ts"
import { normalizeHookTools } from "../../src/core/live/hook-tools.ts"
import { ownValue } from "../../src/core/own-value.ts"
import { itemId } from "../../src/core/verdicts.ts"
import { realCtx } from "../../src/ctx.ts"
import type { FactoryParameterDef } from "../../src/factory-contracts.ts"
import { run } from "../../src/main.ts"
import { runTitleOf } from "../../src/server/runs-intent.ts"
import { postUpdate } from "../../src/server/update.ts"
import { blueprintIcon } from "../../src/ui/factory/FactoryCards.tsx"
import { blockIcon } from "../../src/ui/factory/factory-icons.ts"
import { choiceSays, rowHint, rowName } from "../../src/ui/factory/panel/panel-words.ts"
import { orderedChoices, paramLabel } from "../../src/ui/factory/standard-config.ts"
import { memCtx } from "../helpers/memCtx.ts"

const roots: string[] = []
afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

test("a record's own entries are found, inherited ones and absent records are not", () => {
  const table: Record<string, number> = { one: 1 }
  expect(ownValue(table, "one")).toBe(1)
  for (const name of ["constructor", "toString", "__proto__", "two", undefined])
    expect(ownValue(table, name)).toBeUndefined()
  expect(ownValue(undefined, "one")).toBeUndefined()
})

describe("a factory", () => {
  const factory = (yaml: string) =>
    validateFactoryFiles({
      id: "team",
      builtIn: false,
      relDir: ".qualitylayer/factories/team",
      rawFiles: {
        ...readBuiltinBlueprintFiles("delivery").files,
        "factory.yaml": { content: yaml, sha256: sha256Text(yaml) },
      },
    })
  const delivery = String(readBuiltinBlueprintFiles("delivery").files["factory.yaml"]?.content)

  test.each([
    ["suite", /^( +)suite: \S+$/m, "$1suite: constructor", "ql.suite-ref"],
    ["worker", /^( +)worker: \S+$/m, "$1worker: constructor", "ql.review-worker"],
  ])(
    "that names the %s `constructor` without declaring it is refused",
    async (_, from, to, code) => {
      expect(delivery).toMatch(from)
      const { valid, diagnostics } = await factory(delivery.replace(from, to))
      expect(valid).toBe(false)
      expect(
        diagnostics.some(
          (each) => each.code.startsWith(code) && each.message.includes("constructor"),
        ),
        JSON.stringify(diagnostics),
      ).toBe(true)
    },
  )

  test("with a parameter named `constructor` pins its declared default", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "own-value-")))
    roots.push(root)
    const folder = join(root, "shop/.qualitylayer/factories/acme")
    await mkdir(folder, { recursive: true })
    await writeFile(
      join(folder, "factory.yaml"),
      `schemaVersion: "0.2.0"
name: Acme
blueprint:
  extends: ql/standard
  x-qualitylayer: { requires: "^1" }
x-qualitylayer:
  parameters:
    constructor:
      type: boolean
      label: Constructor
      default: true
      scope: task
`,
    )
    const ctx = realCtx({
      cwd: join(root, "shop"),
      env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer"), PATH: "/usr/bin:/bin" },
    })
    const pinned = await pinFactoryClosureForCheckout(
      ctx,
      join(root, "shop"),
      {
        ref: { projectId: "shop", checkoutId: "here", factoryId: "acme" },
        definitionDigest: "",
        overlayRevision: "",
        parameters: {},
      },
      { kind: "manual", by: "cli" },
    )
    expect(Object.getOwnPropertyDescriptor(pinned.parameters, "constructor")?.value).toEqual({
      value: true,
      origin: "factory",
    })
  })

  test("shows a parameter named `constructor` with its own label and choices", () => {
    const def: FactoryParameterDef = {
      id: "constructor",
      type: "enum",
      choices: [
        { value: "b", label: "B" },
        { value: "a", label: "A" },
      ],
      default: "b",
      scope: "task",
      locked: false,
      advanced: false,
    }
    expect(paramLabel(def)).toBe("Constructor")
    expect([rowName(def), rowHint(def), choiceSays(def, "a")]).toEqual([
      "Constructor",
      undefined,
      undefined,
    ])
    expect(orderedChoices(def).map(({ value }) => value)).toEqual(["b", "a"])
  })
})

test("a mark, a format and a check's placeholder named `constructor` are any unknown one's", () => {
  expect(blockIcon("ql/constructor/x")).toBe(blockIcon("ql/something/x"))
  expect(blueprintIcon("ql/constructor")).toBe(blueprintIcon("ql/something"))
  for (const name of ["valueOf", "toString", "constructor"])
    expect(formatRenderValue(42, name as "number")).toBe("42")
  const titleOf = (kind: string) => runTitleOf({ purpose: { kind }, cwd: "/tmp" } as never)
  for (const kind of ["hasOwnProperty", "toString", "constructor"])
    expect(titleOf(kind)).toBe("Draft an answer")
  const vars = { out: "o", worktree: "w", params: { level: "high" } }
  const line = (name: string) => expandCommandTemplate(`check {param:${name}}`, vars, "darwin")
  expect(line("level")).toContain("high")
  expect(line("constructor")).toBe(line("unknown"))
})

describe("a command, an address and a document", () => {
  test("`qualitylayer constructor` is an unknown command", async () => {
    // The exit code of a refusal; the inherited function answered with an object.
    expect(await run(["constructor"], memCtx().ctx)).toBe(1)
  })

  test("a subcommand named `constructor` answers with the usage", async () => {
    const { ctx } = memCtx()
    for (const command of [usageCmd, componentCmd]) {
      const reply = await command(ctx, ["constructor"])
      expect(reply).toMatchObject({ ok: false, error: { code: "bad_args" } })
    }
    const memory = await memoryCmd(ctx, ["constructor"]).catch((cause: Error) => cause.message)
    expect(JSON.stringify(memory)).toContain("usage: ")
  })

  test("a tool, a word and a verdict named `constructor` are read as any unknown one", () => {
    const [tool, other] = ["constructor", "SomethingNew"]
    expect(describeClaudeTool(tool, {})).toEqual(describeClaudeTool(other, {}))
    expect(describeClaudeTool(tool, {}).tool).toBe("other")
    const payload: Record<string, unknown> = { tool_call: { name: tool, args: { a: 1 } } }
    normalizeHookTools(payload)
    expect(payload).toMatchObject({ tool_name: tool, tool_input: { a: 1 } })
    expect(itemId("constructor works")).toBeNull()
  })

  test("an update action, a schema and a marker named `constructor` do not exist", async () => {
    expect(await postUpdate(memCtx().ctx, "constructor")).toMatchObject({
      ok: false,
      error: { message: "unknown update action: constructor" },
    })
    expect(getSchemaText("constructor")).toBeNull()
    const { problems } = parseMarkers("<!-- ql:constructor -->\n\ntext\n\n<!-- /ql -->\n")
    expect(problems[0]?.message).toContain("is not a marker QualityLayer fills")
  })
})
