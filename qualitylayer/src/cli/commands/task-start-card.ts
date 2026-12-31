// `task start --card B-3`: the agent takes an idea of the Board into its own session.

import { detectAgent } from "../../core/agents/detect.ts"
import { readLedger } from "../../core/board/store.ts"
import { freeCard, takeCard } from "../../core/board/take.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"
import { bad, START_USAGE } from "./task-start-usage.ts"

export function cardFlag(flags: Record<string, string | true>): Result<string | undefined> {
  const { card } = flags
  if (card === undefined) return ok(undefined)
  if (card === true || !/^B-\d+$/.test(card))
    return bad(`--card takes one card of the Board, such as B-3. ${START_USAGE}`)
  if (flags.plan === true)
    return bad(
      `--card starts the task in this session. For the App's own agent: qualitylayer board start ${card}`,
    )
  return flags.type === "chat" || flags.type === "review"
    ? bad(`A card becomes a feature or a bug fix: drop --type or --card. ${START_USAGE}`)
    : ok(card)
}

/** The start with the factory chosen on the card, unless the command names one. */
export async function withCard(ctx: Ctx, input: ParsedTaskStart): Promise<Result<ParsedTaskStart>> {
  if (input.card === undefined) return ok(input)
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  try {
    const { factory } = freeCard(repo.data, await readLedger(ctx, repo.data), input.card)
    if (!factory || input.factoryId) return ok(input)
    const given = new Set(input.params.map((pair) => pair.split("=")[0]))
    const own = Object.entries(factory.parameters ?? {}).filter(([key]) => !given.has(key))
    const params = [...own.map(([key, value]) => `${key}=${value}`), ...input.params]
    return ok({ ...input, factoryId: factory.id, params })
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

/** What stops a start on the card's own factory, with the way to another one. */
export const namesCardFactory = (
  { error }: Extract<Result<unknown>, { ok: false }>,
  { card, factoryId }: ParsedTaskStart,
): Result<never> => ({
  ok: false,
  error: {
    ...error,
    message: `${error.message} ${card} is set to the factory ${factoryId}; --factory <ref> starts it on another.`,
  },
})

export async function startOnCard(
  ctx: Ctx,
  card: string | undefined,
  start: () => Promise<Result<unknown>>,
): Promise<Result<unknown>> {
  if (card === undefined) return start()
  const repo = await resolveBoundRepo(ctx)
  return repo.ok ? takeCard(ctx, repo.data, card, detectAgent(ctx.env), start) : repo
}
