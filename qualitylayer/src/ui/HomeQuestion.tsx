// Existing taskless question data remains available for its original owner.
// Home renders real task and Team ask summaries, never these question forms.

import type { Api } from "./api.ts"
import { useQuery } from "./hooks.ts"

/** Events invalidate one resource; a new task-list object never changes its identity. */
export function useHomeQuestions(api: Api, version: number) {
  return useQuery(
    async () => (typeof api.homeQuestions === "function" ? api.homeQuestions() : []),
    [api, version],
  )
}
