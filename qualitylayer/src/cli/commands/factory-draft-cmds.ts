// `qualitylayer factory draft show | save | discard <ref>`: the draft an agent made in the App with
// Adapt with agent, which lies beside the repository until it is saved.

import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import {
  type DraftPlace,
  discardFactoryDraft,
  factoryDraftDirOf,
  followLiveFactory,
} from "../../core/factory/draft.ts"
import {
  agentWorksOnDraft,
  saveWaitingDraft,
  waitingDraft,
} from "../../core/factory/draft-waiting.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { type Ctx, err, type Result } from "../../ctx.ts"
import type {
  FactoryDiagnostic,
  FactoryDraftFile,
  FactoryDraftState,
} from "../../factory-contracts.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { strictArgs } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

export const DRAFT_USAGE =
  'qualitylayer factory draft show <ref> | draft save <ref> [--merged | --over --asked "<the person\'s words>"] | draft discard <ref> --asked "<the person\'s words>" [--json]   (--merged: you brought the repository\'s newer changes into the draft; --over: replace them)'

const folderOf = (ctx: Ctx, place: DraftPlace, factory: string) =>
  factoryDraftDirOf(ctx, {
    kind: "factory",
    project: place.projectId,
    checkout: place.checkoutId,
    factory,
    request: "",
  })

const noDraft = (factory: string) =>
  bad(
    factory.startsWith("ql/")
      ? `${factory} is built in and has no draft. Copy it first: factory copy ${factory}`
      : `No draft of ${factory} waits.`,
  )

const problemLine = (d: FactoryDiagnostic) => `  ${d.file}:${d.line ?? 1} ${d.message}`
const changeOf = ({ before, after }: FactoryDraftFile) =>
  before === null ? "new" : after === null ? "removed" : "changed"

function savedReply(
  result: NonNullable<Awaited<ReturnType<typeof saveWaitingDraft>>>,
  factory: string,
  folder: string | undefined,
): Result<unknown> {
  if ("moved" in result)
    return bad(
      `${result.moved.join(", ")} changed in the repository since this draft began. Bring those changes into the draft in ${folder}, then run \`qualitylayer factory draft save ${factory} --merged\`; or, when the person wants the draft to replace them, --over --asked "<their exact words>".`,
    )
  if ("problems" in result)
    return err({
      code: "validation_failed",
      message: `The draft of ${factory} has problems. Fix them in ${folder}, then save again.`,
      errors: result.problems.map((d) => ({
        line: d.line ?? 1,
        rule: d.code,
        message: `${d.file}: ${d.message}`,
        fix_hint: d.hint ?? "Fix the reported issue.",
        severity: d.severity,
      })),
    })
  return {
    ok: true,
    data: { factoryId: factory, saved: true },
    terminalText: `Saved the draft of ${factory} into the repository.`,
  }
}

type Waiting = {
  ctx: Ctx
  place: DraftPlace
  factory: string
  folder: string | undefined
  draft: FactoryDraftState
  asked: string | undefined
  over: boolean
  merged: boolean
}

async function showDraft({ factory, folder, draft }: Waiting): Promise<Result<unknown>> {
  return {
    ok: true,
    data: { factoryId: factory, folder, ...draft },
    terminalText: [
      `Draft of ${factory} in ${folder}${draft.valid ? "" : ", with problems"}`,
      ...draft.files.map((file) => `  ${changeOf(file)}  ${file.relPath}`),
      ...draft.problems.map(problemLine),
    ].join("\n"),
  }
}

async function saveDraft(waiting: Waiting): Promise<Result<unknown>> {
  const { ctx, place, factory, folder, asked, over, merged } = waiting
  if (over) {
    const allowed = await personAsked(ctx, {
      quote: asked,
      what: "replaces the repository's newer changes",
    })
    if (!allowed.ok) return allowed
  }
  if (merged) await followLiveFactory(ctx, place, factory, true)
  const result = await saveWaitingDraft(ctx, place, factory, over)
  return result ? savedReply(result, factory, folder) : noDraft(factory)
}

async function discardDraft({ ctx, place, factory, asked }: Waiting): Promise<Result<unknown>> {
  const allowed = await personAsked(ctx, { quote: asked, what: "discards a draft" })
  if (!allowed.ok) return allowed
  if (agentWorksOnDraft(ctx, place, factory))
    return bad("An agent still works on this draft. Stop it first, then discard the draft.")
  await discardFactoryDraft(ctx, place, factory)
  return {
    ok: true,
    data: { factoryId: factory, discarded: true },
    terminalText: `Discarded the draft of ${factory}. The repository's files are as they were.`,
  }
}

const ACTIONS = new Map([
  ["show", showDraft],
  ["save", saveDraft],
  ["discard", discardDraft],
])

export async function handleDraft(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, DRAFT_USAGE, {
    values: ["asked"],
    switches: ["over", "merged"],
    max: 2,
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  const [name = "", ref] = words
  const action = ACTIONS.get(name)
  const over = on("over")
  const merged = on("merged")
  const misplaced = (over && merged) || ((over || merged) && name !== "save")
  if (!action || !ref || misplaced) return bad(`usage: ${DRAFT_USAGE}`)
  const here = await repoAt(ctx)
  if (!here.ok) return here
  const place = here.data
  const factory = canonicalFactoryId(ref)
  try {
    const draft = factory.startsWith("ql/") ? null : await waitingDraft(ctx, place, factory)
    const folder = folderOf(ctx, place, factory)
    return draft === null
      ? noDraft(factory)
      : await action({ ctx, place, factory, folder, draft, asked: values.asked, over, merged })
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}
