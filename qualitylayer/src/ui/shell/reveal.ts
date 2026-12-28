// Takes the focus to what a click on the task's bar promised, once the page has drawn it: a stage's
// page and the agent's panel are loaded when they first open.

const WAIT_MS = 3000
const EVERY_MS = 50

function whenDrawn(
  find: () => HTMLElement | undefined,
  act: (element: HTMLElement) => void,
  until = Date.now() + WAIT_MS,
): void {
  const element = find()
  if (element) act(element)
  else if (Date.now() < until) setTimeout(() => whenDrawn(find, act, until), EVERY_MS)
}

/** The person's decision on a factory's own stage; one stage waits at a time. */
export function revealStageDecision(): void {
  whenDrawn(
    () => document.querySelector<HTMLElement>("[data-stage-decision]") ?? undefined,
    (card) => {
      card.scrollIntoView?.({ block: "nearest" })
      card.focus({ preventScroll: true })
    },
  )
}

/** The agent's own window, where its panel may open on the Conversation. */
export function showAgentTerminal(): void {
  whenDrawn(
    () => document.getElementById("rs-tab-terminal") ?? undefined,
    (tab) => tab.click(),
  )
}

/** Where the person writes to the task's agent: the Conversation's field, or its Terminal. */
export function focusAgentInput(): void {
  whenDrawn(
    () =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '[data-testid="agent-window"] textarea:not(:disabled)',
        ),
      ].find((field) => field.closest("[hidden], [inert], [aria-hidden='true']") === null),
    // The panel takes the focus as it opens; the field takes it from there.
    (field) => setTimeout(() => field.focus({ preventScroll: true }), EVERY_MS),
  )
}
