/** One end for a chain of steps (git, Qlty, a lock), so together they stay inside a hook's time. */
export type Deadline = {
  /** `ms`, or what is left when that is less; throws once nothing is. */
  within(ms: number): number
}

export function deadlineIn(total: number): Deadline {
  const end = performance.now() + total
  return {
    within(ms) {
      const left = Math.floor(Math.min(ms, end - performance.now()))
      if (left < 1) throw new Error("the time for this check ran out")
      return left
    },
  }
}
