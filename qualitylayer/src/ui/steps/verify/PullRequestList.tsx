// The last list of a task: its open pull request, until it is merged. What waits on the person stands
// above it as the one card that asks; the checks, reviewers and comments are closed rows like every
// other stage's. Read from the task's own `pull-request.json`, which the server keeps current while a
// window is open.

import { readByGh } from "../../../core/ship/pr-words.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useNow } from "../../hooks.ts"
import { PullRequestTurn } from "../../turn/PullRequestTurn.tsx"
import { pullRequestItems } from "../progress/pull-request-items.ts"
import { StageList } from "../progress/StageList.tsx"

/** Where the pull request is read on the web, as its links name it. */
export function forgeNameOf(url: string): string {
  if (/bitbucket/i.test(url)) return "Bitbucket"
  if (/gitlab/i.test(url)) return "GitLab"
  return url === "" || readByGh(url) ? "GitHub" : (URL.parse(url)?.host ?? "its host")
}

export function PullRequestList({
  task,
  api,
  reload,
}: {
  task: TaskDetail
  api?: Api | undefined
  reload?: (() => void) | undefined
}) {
  const life = task.pullRequest
  const now = useNow(life?.state === "open", 60_000)
  if (task.stage !== "shipped" || life?.state !== "open") return null
  const items = pullRequestItems(
    life,
    api
      ? async (thread) => {
          await api.handPullRequestThread(task.id, thread)
          reload?.()
        }
      : undefined,
  )
  return (
    <div className="pr-top" data-testid="pull-request-top">
      <PullRequestTurn task={task} api={api} reload={reload} />
      <StageList title="Checks and comments" items={items} now={now} />
      {life.followed ? (
        items.length === 0 ? (
          <p className="sl-empty">{forgeNameOf(life.url)} has reported no checks yet.</p>
        ) : null
      ) : (
        <p className="sl-now">
          {life.url === "" || readByGh(life.url)
            ? "The pull request is not followed here: gh is not installed."
            : `Checks and comments show on ${forgeNameOf(life.url)} only.`}
        </p>
      )}
    </div>
  )
}
