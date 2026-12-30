// The demo's checkout, for the start card's *Lands on* row: the demo task is on `dev` at `impl-start`
// and on `main` at `impl-start-main`. The story (`?story`) made `feat/usage-billing` when the task was
// created, so the task is already on it.

import type { BranchApi } from "../../start-branch.ts"
import type { Moment } from "./moments.ts"

export const demoBranch = (
  moment: Moment | undefined,
  task: string,
  story: boolean,
): BranchApi => ({
  read: async (id) => {
    if (id !== task) throw new Error("The demo has a checkout only for its demo task.")
    const onBase = moment === "impl-start-main"
    return {
      branch: onBase ? "main" : story ? "feat/usage-billing" : "dev",
      base: "main",
      onBase,
      suggested: "ql/usage-based-billing",
    }
  },
})
