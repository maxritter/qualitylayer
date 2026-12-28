// A message that waits in the App until its agent takes input: whoever wrote it learns here whether the
// agent got it, and may take it back until then.

type Waiting = { received: Promise<boolean>; settle: (received: boolean) => void }

const waiting = new Map<string, Waiting>()
const going = new Map<string, Promise<unknown>>()

/** True once the agent got it; false when it will not get it from here. */
export function whenReceived(id: string): Promise<boolean> {
  const known = waiting.get(id)
  if (known) return known.received
  const { promise, resolve } = Promise.withResolvers<boolean>()
  waiting.set(id, { received: promise, settle: resolve })
  return promise
}

export function settle(id: string, received: boolean): void {
  waiting.get(id)?.settle(received)
  waiting.delete(id)
}

/** Sends a message that waited; true when it waits no more, also because it was taken back meanwhile. */
export async function deliverHeld<T extends { id: string; recorded?: true }>(
  item: T,
  deliver: (item: T) => Promise<boolean>,
): Promise<boolean> {
  if (item.recorded && !waiting.has(item.id)) return true
  const sent = deliver(item)
  going.set(
    item.id,
    sent.catch(() => false),
  )
  try {
    const received = await sent
    if (received) settle(item.id, true)
    return received
  } finally {
    going.delete(item.id)
  }
}

/** Whether it can still be taken back: one that is being typed into the agent now is waited for. */
export async function stillWaiting(id: string): Promise<boolean> {
  await going.get(id)
  return waiting.has(id)
}

/** A queue ended: what is still recorded where it was written goes back there, the rest is returned. */
export function letGo<T extends { id: string; recorded?: true }>(items: readonly T[] = []): T[] {
  for (const { id, recorded } of items) if (recorded) settle(id, false)
  return items.filter(({ recorded }) => !recorded)
}
