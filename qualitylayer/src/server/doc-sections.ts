// GET /api/tasks/:id/sections/:name: one task document served split into its sections, each with
// its `show` and `writer` from the schema of the role the file plays. The step page draws the lead
// sections and the Reader every section, both from this one response.

import { join } from "node:path"
import { isChatDocument } from "../core/chat/documents.ts"
import { roleOf } from "../core/docs/names.ts"
import { schemaForTask } from "../core/factory-runtime/task-schema.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { publicationContext } from "../publication-fs.ts"
import { locate } from "./api.ts"
import { type DocSections, splitSections } from "./doc-sections-split.ts"

/** The task folder's numbered documents; reviews and records are not served here. */
const DOC_NAME = /^\d{2}-[a-z-]+\.md$/

export async function docSections(
  ctx: Ctx,
  id: string,
  name: string,
): Promise<Result<{ sections: DocSections }>> {
  if (!DOC_NAME.test(name) && !isChatDocument(name))
    return err({ code: "bad_args", message: `"${name}" is not a task document` })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  if (isChatDocument(name)) ctx = publicationContext(ctx, task)
  const path = join(task.dir, name)
  let markdown: string
  try {
    if (!(await ctx.fs.exists(path)))
      return err({ code: "no_task", message: `${name} does not exist yet` })
    markdown = await ctx.fs.readFile(path)
  } catch {
    return err({ code: "no_task", message: `${name} is missing or outside the task` })
  }
  const schema = await schemaForTask(ctx, task, name)
  const cut = splitSections(markdown, schema?.sections ?? [])
  return ok({ sections: { name, role: roleOf(name), ...cut } })
}
