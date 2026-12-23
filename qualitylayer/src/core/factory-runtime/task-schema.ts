// The schema of a task's documents. Standard's is the base; where the task's factory brings a page for
// the step, the file follows the page. Everyone who writes, cuts or prints a step's file asks here.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { roleOf } from "../docs/names.ts"
import { type DocFacts, type DocSchema, schemaForDoc } from "../docs/schema.ts"
import { PAGE_SURFACE, pageOf, pageSchema } from "../factory/page-schema.ts"
import type { Task } from "../task/store.ts"
import { pinnedRunOf } from "./stage-text.ts"

export function schemaOfRun(
  name: string,
  facts: DocFacts,
  run: ResolvedFactoryRun | null | undefined,
): DocSchema | undefined {
  const standard = schemaForDoc(name, facts)
  const step = roleOf(name)
  const page = standard === undefined || step === null ? null : pageOf(run, PAGE_SURFACE[step])
  return standard === undefined || page === null ? standard : pageSchema(standard, page)
}

export const schemaForTask = async (
  ctx: Ctx,
  task: Task,
  name: string,
): Promise<DocSchema | undefined> => schemaOfRun(name, task, await pinnedRunOf(ctx, task))
