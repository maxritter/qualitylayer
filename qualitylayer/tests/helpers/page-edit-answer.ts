// The server's answer when a page is opened for editing, for tests that need Edit on and change nothing.

/** Answers every page's `edit` address with an unlocked, unchanged page. Returns the way back. */
export function answerPageEdit(): () => void {
  const before = globalThis.fetch
  const answer = {
    ok: true,
    revision: "r1",
    locked: null,
    units: [],
    canUndo: false,
    canRedo: false,
    changes: [],
  }
  globalThis.fetch = Object.assign(
    async (...call: Parameters<typeof fetch>) =>
      /\/edit(\?|$)/.test(String(call[0])) ? Response.json(answer) : before(...call),
    { preconnect: before.preconnect },
  )
  return () => {
    globalThis.fetch = before
  }
}
