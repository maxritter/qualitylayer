// How a prompt hook's printed lines go back to an agent that reads JSON only.

/** Runs the hook with its lines held back, then hands them over, also when it failed. */
async function withHeldLines(
  run: () => Promise<void>,
  hand: (lines: string[], print: (line: string) => void) => void,
): Promise<void> {
  const lines: string[] = []
  const print = console.log
  console.log = (...parts: unknown[]) => {
    lines.push(parts.map(String).join(" "))
  }
  try {
    await run()
  } finally {
    console.log = print
    hand(lines, print)
  }
}

/**
 * Copilot reads a prompt hook's output as JSON only and drops plain text, so the lines the prompt
 * hook prints go back as one `additionalContext`, which it adds to the model's context.
 */
export async function asAdditionalContext(run: () => Promise<void>): Promise<void> {
  await withHeldLines(run, (lines, print) => {
    if (lines.length > 0) print(JSON.stringify({ additionalContext: lines.join("\n") }))
  })
}

/**
 * Antigravity's `PreInvocation` hook requires camelCase protojson (`injectSteps` with nested
 * `systemMessage` objects, or `{}` when empty).
 */
export async function asAntigravityInjectSteps(run: () => Promise<void>): Promise<void> {
  await withHeldLines(run, (lines, print) =>
    print(
      lines.length > 0
        ? JSON.stringify({
            injectSteps: [{ systemMessage: { systemMessage: lines.join("\n") } }],
          })
        : "{}",
    ),
  )
}
