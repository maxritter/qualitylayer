// Two tasks of one project ask at the same time: an answer to one leaves the other's questions open, and a
// server that is started again shows the same questions and answers.

import { afterEach, expect, test } from "bun:test"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let server: Cockpit | undefined
let repo: TmpRepo | undefined
afterEach(async () => {
  await server?.kill()
  repo?.cleanup()
})

type Turn = { questions: { id: string }[]; answered: { id?: string; choice: string }[] }

const batch = (id: string) =>
  JSON.stringify({
    id,
    questions: [1, 2, 3].map((n) => ({
      ...{ id: `${id}-q${n}`, question: `${id} decision ${n}?`, choices: ["Keep it", "Change it"] },
      ...{ recommended: 0, points: [] },
    })),
  })

test("another task's answers and a restarted server leave an open batch as it was", async () => {
  await ensureBuilt()
  const home = await tmpRepo()
  repo = home
  const ask = async (title: string, name: string) => {
    const env = { CODEX_THREAD_ID: `session-${name}` }
    const slug = String((await home.run(["task", "start", title, "--app"], { env })).json.task)
    const asked = await home.run(["question", "ask", "--task", slug, "--batch", batch(name)], {
      env,
    })
    expect(asked.json.ok).toBe(true)
    return { slug, env }
  }
  const teams = await ask("Teams alongside Slack", "teams")
  const exports = await ask("Export the report", "export")

  const live = await startCockpit(home)
  server = live
  const { tasks } = (await live.json("/api/tasks")) as { tasks: { id: string; slug: string }[] }
  const route = ({ slug }: { slug: string }) =>
    `/api/tasks/${encodeURIComponent(tasks.find((task) => task.slug === slug)?.id ?? "")}/interaction`
  const turnOf = async (at: Cockpit, task: { slug: string }) => {
    const { interaction } = (await at.json(route(task))) as { interaction: { turn: Turn } }
    const { questions, answered } = interaction.turn
    return {
      open: questions.map(({ id }) => id),
      answered: answered.map(({ id, choice }) => [id, choice]),
    }
  }
  const answer = async (task: { slug: string }, name: string, n: number) => {
    const reply = await live.api(`${route(task)}/turn/answer`, {
      method: "POST",
      body: JSON.stringify({ batch: name, id: `${name}-q${n}`, choice: 1 }),
    })
    expect(reply.status).toBe(200)
  }
  await answer(teams, "teams", 2)
  await answer(exports, "export", 1)
  await answer(exports, "export", 3)

  const before = [await turnOf(live, teams), await turnOf(live, exports)]
  expect(before).toEqual([
    { open: ["teams-q1", "teams-q3"], answered: [["teams-q2", "Change it"]] },
    {
      open: ["export-q2"],
      answered: [
        ["export-q1", "Change it"],
        ["export-q3", "Change it"],
      ],
    },
  ])

  await live.kill()
  const again = await startCockpit(home)
  server = again
  expect([await turnOf(again, teams), await turnOf(again, exports)]).toEqual(before)
  // Each agent hears its own answers only.
  for (const [{ slug, env }, ids] of [
    [teams, ["teams-q2"]],
    [exports, ["export-q1", "export-q3"]],
  ] as const) {
    const heard = (await home.run(["question", "poll", "--task", slug], { env })).json
    expect((heard.answered_meanwhile as { id: string }[]).map(({ id }) => id)).toEqual([...ids])
  }
})
