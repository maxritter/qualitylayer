// A building block's data for a reader without the App, as a pull request's: the text its component
// draws where no picture can stand, in place of the JSON the agent wrote.

import type { Ctx } from "../../ctx.ts"
import { renderFallbackMarkdown } from "../factory/component-render.ts"
import { validateComponentTree } from "../factory/components/manifest.ts"
import { componentEngine } from "../factory/index.ts"
import type { Task } from "../task/store.ts"
import { extractQlDataFences } from "./component-data.ts"
import { checkoutIdOf } from "./paths.ts"
import { pinnedRunOf } from "./stage-text.ts"

const FENCE = /^```ql-data\b[\s\S]*?^```[^\S\n]*$/gm

async function textOf(ctx: Ctx, task: Task, fence: string): Promise<string> {
  const [found] = extractQlDataFences(fence)
  const run = await pinnedRunOf(ctx, task)
  if (found === undefined || found[1].data === null || run == null) return ""
  const [ref, { data }] = found
  const scope = { projectId: run.projectId, checkoutId: checkoutIdOf(task.repoRoot) }
  try {
    const { descriptor, rawFiles } = await componentEngine.loadComponent(ctx, scope, ref)
    const pinned = run.pinnedSpec.components[ref]
    if (pinned && pinned.digest !== descriptor.digest)
      return fence.replace(/^```ql-data[^\n]*/, "```json")
    const { renderSpec } = validateComponentTree({
      ...descriptor,
      folderName: descriptor.name,
      rawFiles,
    })
    if (!renderSpec) return ""
    return renderFallbackMarkdown(
      renderSpec.tier === 1 ? renderSpec.tree : renderSpec.fallback,
      data,
    )
  } catch {
    // A component that is gone leaves its section without the table.
    return ""
  }
}

export async function withDataAsText(ctx: Ctx, task: Task, markdown: string): Promise<string> {
  const fences = markdown.match(FENCE) ?? []
  let text = markdown
  for (const fence of fences) {
    const words = await textOf(ctx, task, fence)
    text = text.replace(fence, () => words)
  }
  return text
}
