import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun, WhenCondition } from "../../factory-contracts.ts"

/** What a condition may ask about the task, beside the files its change touches. */
export type ConditionInput = {
  params?: Readonly<Record<string, string | boolean | number>>
  type?: ResolvedFactoryRun["taskType"]
}

/** Every file the change touches since `base`, new ones Git does not track yet included. */
export async function changedFilesSince(ctx: Ctx, root: string, base: string) {
  const [tracked, untracked] = await Promise.all(
    [
      ["diff", "--name-only", "-z", "--end-of-options", base, "--"],
      ["ls-files", "--others", "--exclude-standard", "-z"],
    ].map((args) => ctx.git.run(root, args, { fresh: true })),
  )
  if (tracked?.code !== 0) return null
  return [tracked, untracked].flatMap((result) => result?.stdout.split("\0").filter(Boolean) ?? [])
}

// Unknown diffs cannot justify skipping a check.
function changeReason(when: WhenCondition, files: readonly string[] | null): string | null {
  if (!files) return null
  const matches = (pattern: string) => {
    const glob = new Bun.Glob(pattern)
    return files.some((path) => glob.match(path))
  }
  if (when.changed?.length && !when.changed.some(matches))
    return `Nothing changed in ${when.changed.join(", ")}.`
  return when.notChanged?.some(matches) ? `The change touches ${when.notChanged.join(", ")}.` : null
}

function paramReason(when: WhenCondition, params: ConditionInput["params"]): string | null {
  if (!when.param) return null
  const value = params?.[when.param]
  const wanted = when.in ?? [when.is ?? true]
  if (value !== undefined && wanted.includes(value)) return null
  return `Runs only when ${when.param} is ${wanted.join(" or ")}.`
}

function typeReason({ type: wanted }: WhenCondition, type: ConditionInput["type"]): string | null {
  if (!wanted || !type) return null
  return wanted === (type === "bugfix" ? "bug" : type) ? null : `Runs only for a ${wanted}.`
}

export function skipReason(
  when: WhenCondition | undefined,
  files: readonly string[] | null,
  about: ConditionInput,
): string | null {
  if (!when) return null
  const own =
    changeReason(when, files) ?? paramReason(when, about.params) ?? typeReason(when, about.type)
  if (own) return own
  for (const clause of when.all ?? []) {
    const reason = skipReason(clause, files, about)
    if (reason) return reason
  }
  if (!when.any) return null
  const reasons = when.any.map((c) => skipReason(c, files, about))
  return reasons.includes(null) ? null : reasons.join(" or ") || "No alternative matched"
}

export async function runBoundedParallel<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const concurrency = Math.max(1, Math.min(limit, items.length || 1))
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const runners = Array.from({ length: concurrency }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++
      const item = items[idx]
      if (item !== undefined) results[idx] = await worker(item)
    }
  })
  await Promise.all(runners)
  return results
}
