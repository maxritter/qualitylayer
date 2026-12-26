import type { RefObject } from "react"

/** Runs a read whose answer counts only while no later one started: a slow one never wins. */
export async function latestRead<T>(
  reqRef: RefObject<number>,
  {
    read,
    done,
    failed,
    setLoading,
  }: {
    read: () => Promise<T>
    done: (answer: T) => void
    failed: (cause: unknown) => void
    setLoading: (loading: boolean) => void
  },
): Promise<void> {
  const reqId = ++reqRef.current
  const isLatest = () => reqId === reqRef.current
  setLoading(true)
  try {
    const answer = await read()
    if (isLatest()) done(answer)
  } catch (cause) {
    if (isLatest()) failed(cause)
  } finally {
    if (isLatest()) setLoading(false)
  }
}
