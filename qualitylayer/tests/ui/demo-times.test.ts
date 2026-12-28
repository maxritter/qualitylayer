// The demo's numbers and times agree wherever they stand: what the task list says is what Home and the
// task's page say. The website's pictures are taken from it.

import { expect, test } from "bun:test"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { storyWorldApi } from "../../src/ui/demo/story-world.ts"
import { MOMENT_IDS, type Moment } from "../../src/ui/demo/task/index.ts"
import { forYouIn } from "../../src/ui/model-attention.ts"
import { ageWords as age, lastChange } from "../../src/ui/sidebar/row-facts.ts"
import { buildView } from "../../src/ui/steps/implement/view.ts"
import { countsOf } from "../../src/ui/steps/implement/view-read.ts"

const demoAt = (moment: Moment) => createDemoApi(() => {}, "plan", {}, moment).api

test("a task waits as long on Home as in the task list, at every moment", async () => {
  for (const moment of MOMENT_IDS) {
    const tasks = await demoAt(moment).tasks()
    const now = Date.now()
    for (const { since, own } of forYouIn({ tasks, project: "", agent: "", now }).items)
      expect(`${moment} ${own.task.id} ${age(since, now)}`).toBe(
        `${moment} ${own.task.id} ${age(lastChange(own.task), now)}`,
      )
  }
})

test("a shipped task is as old in the list as the day it shipped", async () => {
  const tasks = await demoAt("now").tasks()
  const audit = tasks.find((task) => task.id === "audit")
  expect(audit && age(lastChange(audit), Date.now())).toMatch(/^[23] d$/)
})

test("the story's builds count the steps and tasks their page draws", async () => {
  const api = storyWorldApi(demoAt("now"))
  for (const id of ["webhook", "tokens"]) {
    const task = await api.task(id)
    const view = buildView(task, true, Date.now())
    const progress = task.live?.progress
    expect([progress?.done, progress?.total]).toEqual([countsOf(view).done, countsOf(view).total])
    expect(progress?.slice?.n).toBe(view.steps.find(({ status }) => status === "run")?.n)
  }
})
