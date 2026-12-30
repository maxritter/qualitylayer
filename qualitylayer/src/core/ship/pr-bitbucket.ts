// A task's own pull request on Bitbucket Data Center, in the shape `gh` gives one: the record, the card,
// the watch and the wake-ups read both alike. The person's own `bkt` asks the server.

import type { Ctx } from "../../ctx.ts"
import { bitbucket } from "../factory-runtime/round-bitbucket.ts"
import { Refusal } from "../factory-runtime/round-forge.ts"
import type { Task } from "../task/store.ts"
import { bitbucketPlace } from "./pr-address.ts"
import type { PrAccess } from "./pr-record.ts"
import type { PrConversation } from "./pr-threads.ts"
import type { GhPull } from "./pull-request-gh.ts"

type In = Pick<Task, "repoRoot">
type Place = NonNullable<ReturnType<typeof bitbucketPlace>>

const STATES: Record<string, string> = { OPEN: "OPEN", MERGED: "MERGED" }
const OUTCOMES = { passed: "SUCCESS", failed: "FAILURE", running: "PENDING" }
const REVIEWS: Partial<Record<string, string>> = {
  approved: "APPROVED",
  changes: "CHANGES_REQUESTED",
}

/** `bkt` asks the server it is set to: another one can have a request of the same name. */
function mustBeAt(url: string, answered: string): void {
  const { host } = new URL(url)
  if (URL.parse(answered)?.host !== host)
    throw new Refusal(`bkt is not set to ${host}. Sign in there with \`bkt auth login\`.`)
}

/** Bitbucket for what goes beside the request itself, once its server is known to be the right one. */
async function onItsServer(ctx: Ctx, task: In, url: string) {
  const place = bitbucketPlace(url) as Place
  const forge = bitbucket(ctx, task.repoRoot)
  mustBeAt(url, await forge.address(place))
  return { forge, place }
}

/** The request as `gh pr view` would tell it; throws a sentence saying why it cannot be read. */
export async function bitbucketPull(ctx: Ctx, task: In, url: string): Promise<GhPull> {
  const { repo, number } = bitbucketPlace(url) as Place
  const pull = await bitbucket(ctx, task.repoRoot).follow(repo, number)
  mustBeAt(url, pull.url)
  return {
    number,
    title: pull.title,
    body: pull.body,
    url,
    state: STATES[pull.state] ?? "CLOSED",
    isDraft: pull.draft,
    headRefName: pull.branch,
    headRefOid: pull.head,
    baseRefName: pull.base,
    reviewDecision: pull.objections.length > 0 ? "CHANGES_REQUESTED" : "",
    statusCheckRollup: pull.checks.map(({ name, result, detail }) => ({
      name,
      state: OUTCOMES[result],
      targetUrl: detail,
    })),
    // One verdict is one event, whatever is pushed after it.
    latestReviews: pull.reviewers.flatMap(({ name, state, commit }) =>
      REVIEWS[state] === undefined
        ? []
        : [{ id: `${name}:${commit}`, author: { login: name }, state: REVIEWS[state] }],
    ),
    reviewRequests: pull.reviewers.flatMap(({ name, state }) =>
      state === "asked" ? [{ login: name }] : [],
    ),
    mergeable: pull.conflicted ? "CONFLICTING" : "MERGEABLE",
    vetoes: pull.vetoes,
    ...(pull.mergeCommit === undefined ? {} : { mergeCommit: { oid: pull.mergeCommit } }),
  }
}

/** Every open comment with its answers, oldest first; null when `bkt` cannot say. */
export async function bitbucketConversation(
  ctx: Ctx,
  task: In,
  url: string,
): Promise<PrConversation | null> {
  try {
    const { forge, place } = await onItsServer(ctx, task, url)
    const { threads, remarks } = await forge.conversation(place)
    const once = new Map(threads.map((thread) => [thread.id, thread]))
    return {
      threads: [...once.values()].map((thread) => ({
        ...thread,
        comments: thread.comments
          .map((comment) => ({ ...comment, url: `${url}/overview?commentId=${comment.id}` }))
          .sort((a, b) => a.at - b.at),
      })),
      remarks,
    }
  } catch {
    return null
  }
}

/** Who of the people who wrote can write to the repository; each is asked about once. */
export async function bitbucketAccess(
  ctx: Ctx,
  task: In,
  url: string,
  { threads }: PrConversation,
  known: PrAccess,
): Promise<PrAccess> {
  const unknown = threads
    .flatMap(({ comments }) => comments)
    .filter(({ mine, by }) => !mine && known[by] === undefined)
  if (unknown.length === 0) return known
  const asked = await onItsServer(ctx, task, url)
    .then(({ forge, place }) => forge.access(place, { threads: [], remarks: unknown }))
    .catch(() => ({}))
  return { ...known, ...asked }
}

/** Posts the author's answer under a comment; null when it is there, else why not. */
export const bitbucketReply = (
  ctx: Ctx,
  task: In,
  url: string,
  { thread, body }: { thread: string; body: string },
): Promise<string | null> =>
  onItsServer(ctx, task, url)
    .then(({ forge, place }) => forge.reply(place, body, thread))
    .then(
      () => null,
      (cause: Error) => cause.message,
    )
