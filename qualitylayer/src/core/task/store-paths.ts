// The files of a task's folder: which file holds what, and the text the build reads the plan from.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  agentFileOf,
  type DocRole,
  EARLIER_IDENTITY_FILE,
  folderDoc,
  IDENTITY_FILE,
} from "../docs/names.ts"
import type { Task } from "./store.ts"

/** The task's identity file: the Plan, whose front matter holds the layout, type, stage and settings. */
export function readmePath(task: Pick<Task, "dir"> & { earlier?: true }): string {
  return join(task.dir, task.earlier === true ? EARLIER_IDENTITY_FILE : IDENTITY_FILE)
}

/** The file a role has in this task; a details role is a section of the document that owns it. */
export function taskDocPath(task: Pick<Task, "dir">, role: DocRole): string {
  return join(task.dir, folderDoc(role))
}

/**
 * The text the build and its checks read the plan from, or null before it exists: the Plan, its
 * agents' file (patterns and project checks) and the build's cards together. A reader of the slices
 * and cards takes the cards' own reader, not this text.
 */
export async function planDetailsText(ctx: Ctx, task: Pick<Task, "dir">): Promise<string | null> {
  const paths = [
    taskDocPath(task, "plan"),
    join(task.dir, agentFileOf("plan")),
    taskDocPath(task, "implement"),
    join(task.dir, agentFileOf("implement")),
  ]
  const texts: string[] = []
  for (const path of paths) if (await ctx.fs.exists(path)) texts.push(await ctx.fs.readFile(path))
  return texts.length === 0 ? null : texts.join("\n\n")
}
