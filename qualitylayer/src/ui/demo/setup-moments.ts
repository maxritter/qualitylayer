/**
 * The states of `?screen=setup` a new person meets besides the default: no licence yet, a trial that
 * ended, no connection for the licence, agents installed but none signed in, and every step done.
 */
export type SetupMoment = "no-licence" | "trial-ended" | "offline" | "signed-out" | "done"

const SETUP_MOMENTS: readonly SetupMoment[] = [
  "no-licence",
  "trial-ended",
  "offline",
  "signed-out",
  "done",
]

export function setupMomentFrom(search: string): SetupMoment | undefined {
  const asked = new URLSearchParams(search).get("state")
  return SETUP_MOMENTS.find((moment) => moment === asked)
}
