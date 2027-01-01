// `qualitylayer factory draft begin | show | save | discard <ref>`: a change to a factory that lies apart
// from it until it is saved, whether the agent began it here or in the App with Adapt with agent.

import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { givenUp } from "../../core/factory/allowed.ts"
import { canonicalFactoryId } from "../../core/factory/discovery.ts"
import {
  beginFactoryDraft,
  type DraftBegun,
  type DraftPlace,
  discardFactoryDraft,
  draftBegun,
  factoryDraftDirOf,
  followLiveFactory,
  readFactoryDraft,
  savedDraftAllows,
} from "../../core/factory/draft.ts"
import { agentWorksOnDraft, saveWaitingDraft } from "../../core/factory/draft-waiting.ts"
import { mayLoosen } from "../../core/run/asked-to-loosen.ts"
import { isOwnSession, personAsked, type Said } from "../../core/run/person-asked.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  FactoryDiagnostic,
  FactoryDraftFile,
  FactoryDraftState,
} from "../../factory-contracts.ts"
import { validationFailed } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"
import { strictArgs, withWords } from "./shared.ts"

const bad = (message: string) => err({ code: "bad_args", message })

const ASKED = `--asked "<the person's words>"`
export const DRAFT_USAGE = `qualitylayer factory draft begin <ref> | draft show <ref> | draft save <ref> [--merged | --over] [${ASKED}] | draft discard <ref> [${ASKED}] [--json]   (begin: a folder with the factory's files, to edit; save: takes their words where an approval or a review goes; --merged: you brought the factory's newer changes into the draft; --over ${ASKED}: replace them; discard: your own draft needs no words)`

/** Where a draft of this factory lies. */
export const draftFolder = (ctx: Ctx, place: DraftPlace, factory: string): string =>
  factoryDraftDirOf(ctx, {
    kind: "factory",
    project: place.projectId,
    checkout: place.checkoutId,
    factory,
    request: "",
  }) ?? ""

/** Why there is no draft to work on, with the command that helps. */
export const noDraft = (factory: string) =>
  bad(
    factory.startsWith("ql/")
      ? `${factory} is built in and has no draft. Copy it first: qualitylayer factory copy ${factory} --as <name>`
      : `There is no draft of ${factory}. Begin one: qualitylayer factory draft begin ${factory}`,
  )

const problemLine = (d: FactoryDiagnostic) => `  ${d.file}:${d.line ?? 1} ${d.message}`
const changeOf = ({ before, after }: FactoryDraftFile) =>
  before === null ? "new" : after === null ? "removed" : "changed"

type Given = { asked: string | undefined; over: boolean; merged: boolean }
type Call = { ctx: Ctx; place: DraftPlace; factory: string; folder: string } & Given

const beganWords = (ctx: Ctx, begun: DraftBegun | null): string => {
  if (begun === null) return "begun before 16.3"
  const who = begun.by === null ? "in the App" : `by ${AGENT_NAMES[begun.by.agent]}`
  const own = isOwnSession(ctx, begun.by) ? "by this session" : who
  return `begun ${own} at ${new Date(begun.at).toLocaleString("sv-SE").slice(0, 16)}`
}

function nextOf({ factory, folder }: Call, { files, valid }: FactoryDraftState): string {
  if (files.length === 0)
    return `Edit the files in ${folder}, then run \`qualitylayer factory validate ${factory} --draft\`.`
  return valid
    ? `\`qualitylayer factory plan ${factory}\` says what it newly allows; then \`qualitylayer factory draft save ${factory}\`.`
    : `Fix the problems in ${folder}, then run \`qualitylayer factory validate ${factory} --draft\`.`
}

async function showDraft(call: Call): Promise<Result<unknown>> {
  const { ctx, place, factory, folder } = call
  const draft = await readFactoryDraft(ctx, place, factory)
  if (!draft) return noDraft(factory)
  const begun = await draftBegun(ctx, place, factory)
  const { files, valid, problems } = draft
  const next = nextOf(call, draft)
  return {
    ok: true,
    data: {
      ...{ factory, folder, begun, valid, next },
      files: files.map((file) => ({ file: file.relPath, change: changeOf(file) })),
      ...(problems.length > 0 ? { problems } : {}),
    },
    terminalText: [
      `Draft of ${factory} in ${folder}, ${beganWords(ctx, begun)}${valid ? "" : ", with problems"}`,
      ...(files.length === 0 ? ["  Nothing differs from the factory yet."] : []),
      ...files.map((file) => `  ${changeOf(file)}  ${file.relPath}`),
      ...problems.map(problemLine),
      next,
    ].join("\n"),
  }
}

async function beginDraft(call: Call): Promise<Result<unknown>> {
  const { ctx, place, factory } = call
  const caller = sessionCaller(ctx)
  const by = caller.ok && caller.data
  if ((await readFactoryDraft(ctx, place, factory)) === null)
    await beginFactoryDraft(
      ctx,
      place,
      factory,
      by ? { agent: by.agent, session: by.session } : null,
    )
  return showDraft(call)
}

function savedReply(
  result: NonNullable<Awaited<ReturnType<typeof saveWaitingDraft>>>,
  { factory, folder }: Call,
  said: Said | null,
): Result<unknown> {
  if ("moved" in result)
    return bad(
      `${result.moved.join(", ")} changed since this draft began. Bring those changes into the draft in ${folder}, then run \`qualitylayer factory draft save ${factory} --merged\`; or, when the person wants the draft to replace them, --over --asked "<their exact words>".`,
    )
  if ("problems" in result)
    return validationFailed(
      `The draft of ${factory} has problems. Fix them in ${folder}, then save again.`,
      result.problems,
      "Fix the reported issue.",
    )
  return withWords(
    {
      ok: true,
      data: { factory, saved: true },
      terminalText: `Saved the draft of ${factory}. It counts from the next task on.`,
    },
    said,
  )
}

async function saveDraft(call: Call): Promise<Result<unknown>> {
  const { ctx, place, factory, asked, over, merged } = call
  if (over) {
    const allowed = await personAsked(ctx, {
      quote: asked,
      what: "replaces newer changes of the factory",
    })
    if (!allowed.ok) return allowed
  }
  if (merged) await followLiveFactory(ctx, place, factory, true)
  const allows = await savedDraftAllows(ctx, place, factory)
  const agreed = await mayLoosen(ctx, givenUp(allows?.looser ?? []), {
    asked,
    command: ["factory draft save", factory, over ? "--over" : merged ? "--merged" : ""]
      .filter(Boolean)
      .join(" "),
  })
  if (!agreed.ok) return agreed
  const result = await saveWaitingDraft(ctx, place, factory, over)
  return result ? savedReply(result, call, agreed.data) : noDraft(factory)
}

async function discardDraft({ ctx, place, factory, asked }: Call): Promise<Result<unknown>> {
  if ((await readFactoryDraft(ctx, place, factory)) === null) return noDraft(factory)
  const begun = await draftBegun(ctx, place, factory)
  if (!isOwnSession(ctx, begun?.by)) {
    const what = `discards a draft ${beganWords(ctx, begun)}`
    const allowed = await personAsked(ctx, { quote: asked, what })
    if (!allowed.ok) return allowed
  }
  if (agentWorksOnDraft(ctx, place, factory))
    return bad("An agent still works on this draft. Stop it first, then discard the draft.")
  await discardFactoryDraft(ctx, place, factory)
  return ok({
    ...{ factory, discarded: true },
    message: `Discarded the draft of ${factory}. Its files are as they were.`,
  })
}

const ACTIONS = new Map([
  ["begin", beginDraft],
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
  const given: Given = { asked: values.asked, over: on("over"), merged: on("merged") }
  const misplaced = given.over ? given.merged || name !== "save" : given.merged && name !== "save"
  if (!action || !ref || misplaced) return bad(`usage: ${DRAFT_USAGE}`)
  const here = await repoAt(ctx)
  if (!here.ok) return here
  const place = here.data
  const factory = canonicalFactoryId(ref)
  if (factory.startsWith("ql/")) return noDraft(factory)
  try {
    return await action({ ctx, place, factory, folder: draftFolder(ctx, place, factory), ...given })
  } catch (cause) {
    return bad(cause instanceof Error ? cause.message : String(cause))
  }
}
