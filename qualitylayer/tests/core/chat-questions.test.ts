import { expect, test } from "bun:test"
import type { Question } from "../../src/core/task/question.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { present } from "../helpers/present.ts"

const question = (id: string, count = 2): Question => ({
  id,
  number: 1,
  question: `Choose ${id}?`,
  asked: 100,
  recommended: 0,
  why: "Keeps the existing workflow.",
  multi: true,
  choices: Array.from({ length: count }, (_, i) => ({
    label: `Choice ${i + 1}`,
    facts: [`Fact ${i + 1}`],
    diagram: "flowchart LR\n A[Person] --> B[Agent]",
  })),
})

async function adapter() {
  const loaded = await import("../../src/core/task/chat-questions.ts").catch(() => null)
  expect(loaded, "Terminal questions need a native adapter").not.toBeNull()
  if (!loaded) throw new Error("Terminal question adapter is missing")
  return loaded.chatQuestions
}

test("native adapters split calls, preserve ids, context and every multi choice", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const questions = Array.from({ length: 7 }, (_, i) => question(`q${i}`))
  for (const [agent, sizes] of [
    ["claude-code", [4, 3]],
    ["codex", [3, 3, 1]],
  ] as const) {
    const reply = await chatQuestions(ctx, questions, { agent })
    expect(reply.fallback?.calls[0]).toContain("1. Choice 1 (Recommended)")
    expect(reply.fallback?.ids.flat()).toEqual(questions.map((q) => q.id))
    expect(reply.ids.map((ids) => ids.length)).toEqual([...sizes])
    expect(reply.ids.flat()).toEqual(questions.map((q) => q.id))
    const call = reply.calls[0] as { questions: Record<string, unknown>[] }
    const native = call.questions[0] as Record<string, unknown>
    expect(native.question).toContain("Choose q0?")
    expect(JSON.stringify(native)).toContain("Choice 1 (Recommended)")
    expect(JSON.stringify(native)).toContain("Fact 1")
    expect(JSON.stringify(native)).toContain("Person")
    expect(JSON.stringify(native)).not.toContain("flowchart LR")
    if (agent === "claude-code") expect(native.multiSelect).toBe(true)
    else expect(native.question).toContain("type the numbers, for example 1, 3")
  }
  for (const agent of ["pi", "opencode"] as const) {
    const reply = await chatQuestions(ctx, [questions[0] as Question], { agent })
    const native = (reply.calls[0] as { questions: Record<string, unknown>[] }).questions[0]
    expect(native?.[agent === "pi" ? "multi" : "multiple"]).toBe(true)
  }
})

// Each call is the agent's own tool input, as its session record shows it (tests/fixtures/*-picker.jsonl).
test("Antigravity, Grok and Copilot get their own tool's call, with every choice", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const many = question("many", 6)
  const antigravity = await chatQuestions(ctx, [many], { agent: "antigravity" })
  expect(antigravity.tool).toBe("ask_question")
  const asked = (antigravity.calls[0] as { questions: Record<string, unknown>[] }).questions[0]
  expect(asked).toMatchObject({
    question: expect.stringContaining("Choose many?"),
    is_multi_select: true,
  })
  expect(asked?.options).toEqual([
    "Choice 1 (Recommended)",
    ...[2, 3, 4, 5, 6].map((n) => `Choice ${n}`),
    "Tell me more",
    "Not sure",
  ])
  const grok = await chatQuestions(ctx, [many], { agent: "grok" })
  expect(grok.tool).toBe("ask_user_question")
  const shown = (
    grok.calls[0] as { questions: { multi_select: boolean; options: { label: string }[] }[] }
  ).questions[0]
  expect(shown?.multi_select).toBe(true)
  expect(shown?.options.map((o) => o.label)).toEqual(asked?.options as string[])
  const copilot = await chatQuestions(ctx, [many, question("other")], { agent: "copilot" })
  expect(copilot.tool).toBe("ask_user")
  expect(copilot.ids).toEqual([["many", "other"]])
  const form = copilot.calls[0] as {
    message: string
    requestedSchema: { type: string; properties: Record<string, Record<string, unknown>> }
  }
  expect(form.message).toContain("Choose many?")
  expect(form.requestedSchema.type).toBe("object")
  expect(form.requestedSchema.properties.many).toMatchObject({
    type: "array",
    title: "Choose many?",
    items: { type: "string", enum: asked?.options },
  })
})

test("option ceilings preserve all real choices and keep more and unsure accessible", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  for (const agent of ["claude-code", "codex"] as const) {
    const reply = await chatQuestions(ctx, [question("many", 6)], { agent })
    expect(JSON.stringify(reply)).toContain("Choice 6")
    expect(JSON.stringify(reply)).toContain("Type more or not sure in Other")
    const small = await chatQuestions(ctx, [question("small")], { agent })
    const labels = (
      (small.calls[0] as { questions: { options: { label: string }[] }[] }).questions[0]?.options ??
      []
    ).map((o) => o.label)
    expect(labels).toContain("Tell me more")
    if (agent === "claude-code") expect(labels).toContain("Not sure")
  }
})

test("disabled or unavailable native pickers return numbered multi choices without answers", async () => {
  const chatQuestions = await adapter()
  const { ctx, fs } = memCtx({ env: { HOME: "/home/test", CODEX_HOME: "/home/test/codex" } })
  await fs.atomicWrite(
    "/home/test/codex/config.toml",
    "[features]\ndefault_mode_request_user_input = false\n",
  )
  for (const options of [
    { agent: "codex" as const },
    { agent: "pi" as const, nativeAvailable: false },
    { agent: "other" as const },
  ]) {
    const reply = await chatQuestions(ctx, [question("multi")], options)
    expect(reply.agent).toBe("other")
    expect(reply.ids).toEqual([["multi"]])
    expect(reply.calls[0]).toContain("1. Choice 1 (Recommended)")
    expect(reply.calls[0]).toContain("type the numbers, for example 1, 3")
    expect(reply.calls[0]).toContain("Tell me more")
    expect(reply.calls[0]).toContain("Not sure")
  }
  expect([...fs.files.keys()].some((key) => key.endsWith("questions.json"))).toBe(false)
})

test("an empty question list produces no native or fallback calls", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  for (const agent of ["claude-code", "codex", "pi", "opencode", "other"] as const) {
    const reply = await chatQuestions(ctx, [], { agent })
    expect(reply.calls).toEqual([])
    expect(reply.ids).toEqual([])
    if (reply.fallback) {
      expect(reply.fallback.calls).toEqual([])
      expect(reply.fallback.ids).toEqual([])
    }
  }
})

test("explicit multi recommendations replace the legacy single recommendation", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const q = { ...question("multiple", 3), recommendedChoices: [1, 2] }
  const reply = await chatQuestions(ctx, [q], { agent: "other" })
  expect(reply.calls[0]).toContain("1. Choice 1:")
  expect(reply.calls[0]).toContain("2. Choice 2 (Recommended):")
  expect(reply.calls[0]).toContain("3. Choice 3 (Recommended):")
  expect(reply.calls[0]).not.toContain("Choice 1 (Recommended)")
})

test("grade-one native options do not repeat the question's reason", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const q = {
    ...question("grade-one"),
    choices: [{ label: "Keep it" }, { label: "Change it" }],
  }
  for (const agent of ["claude-code", "codex", "pi", "opencode"] as const) {
    const reply = await chatQuestions(ctx, [q], { agent })
    const native = present(
      (reply.calls[0] as { questions: { question: string; options: { description: string }[] }[] })
        .questions[0],
      "the first native question",
    )
    expect(native.question.split(present(q.why, "q.why")).length - 1).toBe(1)
    for (const option of native.options)
      expect(option.description).not.toContain(present(q.why, "q.why"))
  }
})

test("a mixed-size batch uses the same native escape controls without changing question identity", async () => {
  const { chatQuestions, matchesChatQuestion } = await import(
    "../../src/core/task/chat-questions.ts"
  )
  const { ctx } = memCtx()
  const questions = [question("two", 2), question("three", 3)]
  for (const agent of ["claude-code", "codex"] as const) {
    const reply = await chatQuestions(ctx, questions, { agent })
    const native = (
      reply.calls[0] as { questions: { question: string; options: { label: string }[] }[] }
    ).questions
    const escapeLabels = (q: (typeof native)[number]) =>
      q.options
        .map((option) => option.label)
        .filter((label) => ["Tell me more", "Not sure"].includes(label))
    expect(escapeLabels(present(native[0], "native[0]"))).toEqual(
      agent === "claude-code" ? ["Tell me more"] : [],
    )
    expect(escapeLabels(present(native[1], "native[1]"))).toEqual(
      escapeLabels(present(native[0], "native[0]")),
    )
    for (let index = 0; index < questions.length; index++) {
      expect(
        await matchesChatQuestion(
          ctx,
          present(questions[index], "questions[index]"),
          present(native[index], "native[index]").question,
          agent,
        ),
      ).toBe(true)
      expect(present(native[index], "native[index]").question).toContain(
        "Type more or not sure in Other",
      )
    }
    expect(JSON.stringify(reply)).toContain("Choice 3")
  }
})

test("approval questions never offer or advertise an unsure answer", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const gate: Question = { ...question("approve"), gate: "final", multi: undefined }
  for (const agent of ["claude-code", "codex", "pi", "opencode", "other"] as const) {
    const reply = await chatQuestions(ctx, [gate], { agent })
    expect(JSON.stringify(reply)).not.toContain("Not sure")
    expect(JSON.stringify(reply)).not.toContain("not sure")
    expect(JSON.stringify(reply)).toContain("more")
  }
  const mixed = await chatQuestions(ctx, [question("normal"), gate], { agent: "claude-code" })
  const native = (mixed.calls[0] as { questions: { options: { label: string }[] }[] }).questions
  for (const q of native)
    expect(q.options.some((option) => option.label === "Not sure")).toBe(false)
})

test("pending V7 OpenCode question keeps its exact original rendering across upgrade", async () => {
  const { chatQuestions, matchesChatQuestion } = await import(
    "../../src/core/task/chat-questions.ts"
  )
  const { ctx } = memCtx()
  const q: Question = {
    id: "q1",
    number: 1,
    asked: 100,
    recommended: 0,
    question: "Should empty input print 0 words or error?",
    why: "Empty input contains no words, so printing 0 keeps counting predictable.",
    choices: [{ label: "Print 0 words" }, { label: "Error" }],
  }
  const captured =
    "Should empty input print 0 words or error?\n\nEmpty input contains no words, so printing 0 keeps counting predictable.\n\n1. Print 0 words (Recommended): Empty input contains no words, so printing 0 keeps counting predictable.\n2. Error: Empty input contains no words, so printing 0 keeps counting predictable."
  expect(await matchesChatQuestion(ctx, q, captured, "opencode")).toBe(true)
  const current = await chatQuestions(ctx, [q], { agent: "opencode" })
  const text = (current.calls[0] as { questions: { question: string }[] }).questions[0]?.question
  if (typeof text !== "string") throw new Error("Expected current native question")
  expect(text).toContain("Choose this option.")
  expect(text).toContain("Type more or not sure in Other")
  expect(await matchesChatQuestion(ctx, q, text, "opencode")).toBe(true)
  for (const changed of [
    { ...q, question: "A different question?" },
    { ...q, why: "Different context." },
    { ...q, choices: [{ label: "Print 99 words" }, { label: "Error" }] },
    { ...q, choices: [...q.choices].reverse() },
    { ...q, found: { asked: "context", text: "Additional evidence", evidence: [], at: 100 } },
  ])
    expect(await matchesChatQuestion(ctx, changed, captured, "opencode")).toBe(false)
  expect(await matchesChatQuestion(ctx, q, `${captured}\nApprove unrelated work`, "opencode")).toBe(
    false,
  )
})

test("V7 comparison retains the full original details and facts rather than guessing a header", async () => {
  const { matchesChatQuestion } = await import("../../src/core/task/chat-questions.ts")
  const { ctx } = memCtx()
  const q: Question = {
    id: "facts",
    number: 1,
    asked: 100,
    recommended: 0,
    question: "Which behavior?",
    why: "Stored reason.",
    choices: [{ label: "Keep", detail: "Detail.", facts: ["Fact."] }, { label: "Change" }],
  }
  const captured =
    "Which behavior?\n\nStored reason.\n\n1. Keep (Recommended): Detail. Fact. Stored reason.\n2. Change: Stored reason."
  expect(await matchesChatQuestion(ctx, q, captured, "opencode")).toBe(true)
  expect(
    await matchesChatQuestion(
      ctx,
      {
        ...q,
        choices: [
          { label: "Keep", detail: "Detail.", facts: ["Changed fact."] },
          { label: "Change" },
        ],
      },
      captured,
      "opencode",
    ),
  ).toBe(false)
})

test("the native picker retains exactly one recommendation marker on a marked label", async () => {
  const chatQuestions = await adapter()
  const { ctx } = memCtx()
  const q = question("native-label", 2)
  q.choices[0] = { label: "Keep the current access rules (Recommended)(recommended) " }
  const result = await chatQuestions(ctx, [q], { agent: "claude-code" })
  expect(result.calls[0]).toMatchObject({
    questions: [
      {
        options: [
          { label: "Keep the current access rules (Recommended)" },
          { label: q.choices[1]?.label },
          { label: "Tell me more" },
          { label: "Not sure" },
        ],
      },
    ],
  })
})
