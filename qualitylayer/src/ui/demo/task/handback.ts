// The demo's change handed back as too small, at `plan-handed-back` (artifacts/app/app-model/data.jsx
// `handback`). The task is closed at Plan: its one item is the hand-back (the request, why, the ready
// prompt), no agent is working, and the Plan file is the short record the agent wrote.

import type { Item } from "../../../core/items.ts"
import type { TaskDetail } from "../../api.ts"
import type { Area } from "./area.ts"
import type { Moment } from "./moments.ts"
import { stepPage } from "./page.ts"

const REQUEST = "Rename the heading Links to Opening links in README.md"
const WHY = "One heading in one file, too small for a Plan"
const PROMPT =
  "In README.md, rename the heading Links to Opening links. Check the rendered heading."

const DOCUMENT = `---
type: feature
layout: three
---

# ${REQUEST}

## Your request

> ${REQUEST}

## Problem

${WHY}. The ready prompt does it in one step without the workflow.

## Ready prompt

${PROMPT}
`

const item = (): Item => ({
  id: "plan:handback:1",
  step: "plan",
  kind: "handback",
  kindLabel: "Handed back",
  family: "answer",
  answers: { options: [] },
  blocking: false,
  state: "settled",
  what: REQUEST,
  why: WHY,
  media: { kind: "prompt", text: PROMPT },
})

export const handback: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (moment !== "plan-handed-back") return task
    return {
      ...task,
      title: REQUEST,
      session: task.session && { ...task.session, state: "waiting" },
      handedBack: { reason: WHY, prompt: PROMPT, words: REQUEST },
      items: [item()],
      openItems: 0,
      parts: {},
      pages: (task.pages ?? []).map((page) =>
        page.step === "plan" ? stepPage("plan", DOCUMENT) : page,
      ),
    }
  },
}
