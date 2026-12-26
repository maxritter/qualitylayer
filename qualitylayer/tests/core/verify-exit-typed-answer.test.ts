// A Verify exit acts on the choice the person picked, never on a fall-through. Typed words that
// name one exit choice ("one more round", "stop") are that choice; words that name none are the
// person's change of Done means only where the App's field says so ("Typing here makes it a
// change"). In chat, words that name no choice decide nothing: the question is asked again, and a
// change of Done means is the amend choice's number or label with the person's words after it.

import { describe, expect, test } from "bun:test"
import { agreedByPerson } from "../../src/core/gate/amend-asked.ts"
import { EXIT_AMEND, EXIT_ROUND, EXIT_STOP } from "../../src/core/next/verify-exit.ts"
import { brief, taskAbandon, verifyVerbCmd } from "../../src/core/next.ts"
import { answerQuestion, askQuestion } from "../../src/core/task/question.ts"
import { appendEvent, readEvents } from "../../src/core/task/store.ts"
import { legacyVerifyExit } from "../helpers/legacyVerifyExit.ts"
import { underItsAgent } from "../helpers/processesAbove.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

type Fixture = Awaited<ReturnType<typeof verifyFixture>>
type Reply = Awaited<ReturnType<typeof verifyVerbCmd>>

const data = (reply: Reply) => {
  if (!reply.ok) throw new Error(reply.error.message)
  return reply.data
}

/** Verify's reply while its exit waits: the question to ask, or what the answer calls for. */
const exitNow = (f: Fixture) => brief(f.ctx, "verify")

/** Two fix rounds spent and a third failed judgement: Verify ends at its question. */
async function atTheCap(f: Fixture): Promise<Reply> {
  for (const _ of [1, 2]) {
    await f.judge(false)
    await verifyVerbCmd(f.ctx, "fix")
    f.commitCode()
  }
  await f.judge(false)
  return legacyVerifyExit(f)
}

/**
 * The agent asks the question the reply hands it and the person types `words`: in the App's field
 * (literal text) or in the agent's chat (read for a choice first).
 */
async function typed(f: Fixture, reply: Reply, words: string, via: "app" | "chat") {
  const question = data(reply).question as Record<string, unknown>
  const task = await f.reload()
  await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
  await f.clock.sleep(1000)
  const asked = await askQuestion(f.ctx, task, { ...question, recommended: 1 })
  if (!asked.ok) throw new Error(asked.error.message)
  const done = await answerQuestion(f.ctx, task, words, {
    via,
    ...(via === "app" ? { literalWords: true } : {}),
  })
  if (!done.ok) throw new Error(done.error.message)
}

/** Whether an agent that passes these words on may amend what the person approved. */
async function mayAmend(f: Fixture, words: string): Promise<boolean> {
  const env = { ...f.ctx.env, get: (name: string) => CHAT[name] ?? f.ctx.env.get(name) }
  const agent = underItsAgent({ ...f.ctx, env })
  return (await agreedByPerson(agent, await f.reload(), words)).ok
}
const CHAT: Record<string, string> = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "exit-chat" }

const VIAS = ["app", "chat"] as const

describe("typed words that name an exit choice are that choice", () => {
  for (const via of VIAS) {
    test(`${via}: "one more round" takes the round, never an amendment`, async () => {
      const f = await verifyFixture()
      await typed(f, await atTheCap(f), "one more round", via)
      const told = data(await exitNow(f))
      expect(told.then_do).toBe("qualitylayer verify fix")
      expect(told.answer).toEqual({ choice: EXIT_ROUND })
      expect(JSON.stringify(told)).not.toContain("plan amend")
      const round = data(await verifyVerbCmd(f.ctx, "fix"))
      expect(round.mode).toBe("fixing")
      const asked = (await readEvents(f.ctx, await f.reload())).filter(
        (e) => e.event === "fix_round_asked",
      )
      expect(asked).toHaveLength(1)
      expect(asked[0]).toMatchObject({ by: "user", answer: { choice: EXIT_ROUND, via } })
    })

    test(`${via}: "stop" stops the task`, async () => {
      const f = await verifyFixture()
      await typed(f, await atTheCap(f), "stop", via)
      const told = data(await exitNow(f))
      expect(told.then_do).toBe("qualitylayer task abandon")
      expect(JSON.stringify(told)).not.toContain("plan amend")
      expect(data(await taskAbandon(f.ctx)).done).toBe(true)
    })

    test(`${via}: the exact labels still work`, async () => {
      for (const [label, thenDo] of [
        [EXIT_ROUND, "qualitylayer verify fix"],
        [EXIT_STOP, "qualitylayer task abandon"],
      ]) {
        const f = await verifyFixture()
        await typed(f, await atTheCap(f), label as string, via)
        expect(data(await exitNow(f)).then_do).toBe(thenDo as string)
      }
    })
  }
})

describe("words that name no choice", () => {
  test("chat: another language is unresolved; asked again, and a clear answer then acts", async () => {
    const f = await verifyFixture()
    const exit = await atTheCap(f)
    await typed(f, exit, "ok à une autre ronde", "chat")
    const again = data(await exitNow(f))
    expect(JSON.stringify(again)).not.toContain("plan amend")
    expect(again.answer).toBeUndefined()
    expect(again.then_do).toContain("question ask")
    const question = again.question as { id: string; choices: { label: string }[] }
    expect(question.id).toBe("verify-exit-3-1-r1")
    expect(question.choices.map((c) => c.label)).toEqual([EXIT_AMEND, EXIT_ROUND, EXIT_STOP])
    expect(String(again.instructions)).toContain("in the person's language")
    expect(String(again.instructions)).toContain("by number")
    // A round is refused until the person answers clearly, and nothing was amended.
    expect((await verifyVerbCmd(f.ctx, "fix")).ok).toBe(false)
    await typed(f, { ok: true, data: again } as Reply, "2", "chat")
    expect(data(await exitNow(f)).then_do).toBe("qualitylayer verify fix")
    expect(data(await verifyVerbCmd(f.ctx, "fix")).mode).toBe("fixing")
  })

  test("chat: the amend choice's number or label with words after it is the person's change", async () => {
    for (const [said, words] of [
      ["1, Done means only the API", "Done means only the API"],
      [`${EXIT_AMEND}: print the commit too`, "print the commit too"],
      ["Change what Done means: print the commit too", "print the commit too"],
    ]) {
      const f = await verifyFixture()
      await typed(f, await atTheCap(f), said as string, "chat")
      const told = data(await exitNow(f))
      expect(told.then_do).toBe(
        'qualitylayer plan amend --by user --note "<their words>" --asked "<their words>"',
      )
      expect(told.answer).toEqual({ choice: EXIT_AMEND, words: words as string })
      expect(await mayAmend(f, words as string)).toBe(true)
    }
  })

  for (const via of VIAS)
    test(`${via}: the amend choice with no words is no amendment; they are asked what should change`, async () => {
      for (const said of [EXIT_AMEND, "1"]) {
        const f = await verifyFixture()
        await typed(f, await atTheCap(f), said, via)
        const again = data(await exitNow(f))
        expect(JSON.stringify(again)).not.toContain("plan amend")
        expect(again.answer).toBeUndefined()
        expect((again.question as { id: string }).id).toBe("verify-exit-3-1-r1")
        expect(String(again.instructions)).toContain("gave no words")
        // In the chat only the amend choice's number or label followed by words changes Done means.
        expect(String(again.instructions)).toContain(
          "Ask them what should change, in their language: in the chat they answer 1 followed by their words (the App's text field needs no number); their words become the amendment.",
        )
      }
    })

  test("Not sure on the amend recommendation is no amendment; on the round it takes the round", async () => {
    for (const [recommended, thenDo] of [
      [0, null],
      [1, "qualitylayer verify fix"],
    ] as const) {
      const f = await verifyFixture()
      const question = data(await atTheCap(f)).question as Record<string, unknown>
      const task = await f.reload()
      await appendEvent(f.ctx, task, { event: "gate_approved", from: "plan" })
      await f.clock.sleep(1000)
      const asked = await askQuestion(f.ctx, task, { ...question, recommended })
      if (!asked.ok) throw new Error(asked.error.message)
      const done = await answerQuestion(f.ctx, task, "", { via: "app", unsure: true })
      if (!done.ok) throw new Error(done.error.message)
      const told = data(await exitNow(f))
      expect(JSON.stringify(told)).not.toContain("plan amend")
      if (thenDo === null) {
        expect(told.answer).toBeUndefined()
        expect((told.question as { id: string }).id).toBe("verify-exit-3-1-r1")
      } else expect(told.then_do).toBe(thenDo)
    }
  })

  test("app: words in the change field are the person's change of Done means", async () => {
    const f = await verifyFixture()
    await typed(f, await atTheCap(f), "Print the commit too, support needs it", "app")
    const told = data(await exitNow(f))
    expect(told.then_do).toBe(
      'qualitylayer plan amend --by user --note "<their words>" --asked "<their words>"',
    )
    expect(told.answer).toEqual({
      choice: EXIT_AMEND,
      words: "Print the commit too, support needs it",
    })
    expect(await mayAmend(f, "Print the commit too, support needs it")).toBe(true)
    expect(await mayAmend(f, "Print the author too")).toBe(false)
  })
})
