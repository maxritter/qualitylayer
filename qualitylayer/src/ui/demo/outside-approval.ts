// Request review on GitHub in the demo (App Model: get-approval-final). The App asks its server at
// `/api/tasks/<id>/outside-approval`; the demo has no server, so the demo's fetch answers it here, in
// the shape of `core/integrations/approval-app.ts`. A push answers with GitHub's compare page; in the
// demo the request is there at once, as #7, which then waits for a review.

import type { OutsideState } from "../../core/integrations/approval-app.ts"

const NUMBER = 7
const REPOSITORY = "https://github.com/acme/platform"

const sentNow = (at: number): NonNullable<OutsideState["sent"]> => ({
  url: `${REPOSITORY}/pull/${NUMBER}`,
  number: NUMBER,
  compare: `${REPOSITORY}/compare/main...demo?expand=1`,
  at,
})

/** What a push for the final review sends, as its dialog names it. */
const SEND: NonNullable<OutsideState["send"]> = {
  head: "63bdc6e1f0a94c7d8b25e3a6c9d0f1427a8b5c3e",
  commits: [
    {
      sha: "63bdc6e1f0a94c7d8b25e3a6c9d0f1427a8b5c3e",
      subject: "Ask the bank before a second charge",
    },
    {
      sha: "2f81ac90d7b34e6581c2a9f0b3d4e5f607182934",
      subject: "Save a key for every payment",
    },
  ],
  places: ["github.com/acme/platform"],
  to: "demo",
}

/** Each task's request as this page has it: nothing pushed until the review is requested. */
export function createDemoOutsideApproval(now = () => Date.now()) {
  const states = new Map<string, OutsideState>()
  return {
    read: (task: string): OutsideState =>
      states.get(task) ?? { sent: null, state: "none", send: SEND },
    // No page opens from the demo: its repository is fictional.
    send: (task: string): OutsideState => {
      const next: OutsideState = { sent: sentNow(now()), state: "waiting", send: SEND }
      states.set(task, next)
      return next
    },
  }
}
