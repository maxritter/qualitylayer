// Why a click's commit did not happen, in the words the Create pull request sheet shows.

/** Why a step did not happen, what was printed, and the state everything is in now. */
export type Stopped = { done: false; why: string; state: string; output?: string; review?: true }

export const stop = (why: string, state: string, extra: Partial<Stopped> = {}): Stopped => ({
  done: false,
  why,
  state,
  ...extra,
})

export const names = (files: string[]) =>
  files.length <= 3
    ? files.join(", ")
    : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`
