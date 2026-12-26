// `hook product-session` and `hook memory-compact`: what a session is told when it starts, and when
// its context was compacted.

import { productSessionGuidance } from "../../core/product/knowledge-prompt.ts"
import type { Ctx } from "../../ctx.ts"
import { markCompacted } from "../../memory-session.ts"
import { compactedBlock, contextOutput, readPrompt } from "./hook-shared.ts"

/**
 * hook memory-compact: every client's compaction signal.
 */
export async function memoryCompact(ctx: Ctx, argument?: string): Promise<void> {
  try {
    const payload = await readPrompt(argument)
    const event = payload.hook_event_name
    if (event === "PreCompact") {
      if (typeof payload.session_id === "string")
        await markCompacted(ctx, payload.session_id.trim(), { servedOnly: true })
      return
    }
    if (!(event === "SessionStart" && payload.source === "compact") && event !== "ContextRequest")
      return
    const [lessons, product] = await Promise.all([
      compactedBlock(ctx, payload),
      productSessionGuidance(ctx, {
        cwd: typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd(),
        session: typeof payload.session_id === "string" ? payload.session_id : undefined,
        startup: true,
      }),
    ])
    const text = [lessons, product].filter(Boolean).join("\n\n")
    if (!text) return
    console.log(
      event === "ContextRequest" ? text : JSON.stringify(contextOutput(event as string, text)),
    )
  } catch {
    // The client's compaction goes on whatever this finds.
  }
}

export async function productSessionHook(ctx: Ctx, argument?: string): Promise<void> {
  const payload = await readPrompt(argument)
  if (payload.hook_event_name !== "SessionStart" || payload.source === "compact") return
  const product = await productSessionGuidance(ctx, {
    cwd: typeof payload.cwd === "string" ? payload.cwd : ctx.env.cwd(),
    session: typeof payload.session_id === "string" ? payload.session_id : undefined,
    startup: true,
  })
  if (product !== null) console.log(JSON.stringify(contextOutput("SessionStart", product)))
}
