import { expect, test } from "bun:test"
import { parseTaskStartArgs } from "../../src/cli/commands/task-start-args.ts"

const noStdin = async () => new Uint8Array()
const refusal = async (...words: string[]) => {
  const result = await parseTaskStartArgs(words, noStdin)
  return result.ok ? "accepted" : result.error.message
}

test("task start refuses misplaced --param, --factory and --gates", async () => {
  expect(await refusal("Add receipts", "--param")).toContain("--param needs <key>=<value>.")
  for (const type of [["--type", "chat"], ["--type=review"]])
    expect(await refusal("Add receipts", "--param", "a=1", ...type)).toContain(
      "--param sets a factory parameter",
    )
  for (const words of [
    ["--factory"],
    ["--factory", "  "],
    ["--factory", "standard", "--type", "chat"],
  ])
    expect(await refusal("Add receipts", ...words)).toContain("--factory needs a task factory ref")
  // A review factory starts without --type, and the refusal says so.
  expect(await refusal("Link", "--factory", "ql/pr-review-triage", "--type", "review")).toContain(
    "leave out --type",
  )
  for (const gates of [["--gates"], ["--gates", "sometimes"]])
    expect(await refusal("Add receipts", ...gates)).toContain("--gates must be one of")
})

test("task start keeps params, a trimmed factory and the gate mode", async () => {
  const gate = "verify-only"
  const result = await parseTaskStartArgs(
    [
      "Add",
      "receipts",
      "--param",
      "a=1",
      "--param=b=2",
      "--factory",
      " standard ",
      "--gates",
      gate,
    ],
    noStdin,
  )
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.data).toMatchObject({
    said: "Add receipts",
    params: ["a=1", "b=2"],
    factoryId: "standard",
    gateMode: gate,
  })
  const plain = await parseTaskStartArgs(["Add receipts"], noStdin)
  expect(plain.ok && "factoryId" in plain.data).toBe(false)
  expect(plain.ok && plain.data.gateMode).toBeUndefined()
})
