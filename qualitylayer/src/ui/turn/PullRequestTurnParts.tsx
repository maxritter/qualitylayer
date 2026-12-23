import type { ReactNode } from "react"
import type { PrCheck, PrThreadRow } from "../../core/ship/pr-record.ts"
import type { PullRequestLife } from "../../core/ship/pr-words.ts"
import { WhoMark } from "../kit/WhoMark.tsx"

const initials = (name: string) =>
  name
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 2)
    .toUpperCase() || "?"

const tail = (path: string) => path.split("/").slice(-2).join("/")
const isUrl = (text: string) => /^https?:\/\//.test(text)

function ThreadEntry({ thread, url }: { thread: PrThreadRow; url: string }) {
  const line = thread.url !== ""
  return (
    <li className="pr-said">
      <span className="pr-av" aria-hidden="true">
        {initials(thread.by)}
      </span>
      <div>
        <div className="pr-said-h">
          <b>{thread.by}</b>
          <span>
            {thread.via} ·{" "}
            <code>
              {tail(thread.path)}
              {thread.line !== null ? `:${thread.line}` : ""}
            </code>
          </span>
        </div>
        <p>{thread.text}</p>
      </div>
      <a
        className="q-link"
        href={line ? thread.url : url}
        target="_blank"
        rel="noreferrer"
        aria-label={`${line ? "Open the line on GitHub" : "Open the pull request on GitHub"}, ${thread.by}'s comment on ${tail(thread.path)}`}
      >
        {line ? "Open the line" : "Open on GitHub"}
      </a>
    </li>
  )
}

function FailedCheckEntry({ check }: { check: PrCheck }) {
  return (
    <li className="pr-said" data-kind="check">
      <span className="pr-av pr-av-bad" aria-hidden="true">
        <WhoMark who="stop" />
      </span>
      <div>
        <div className="pr-said-h">
          <b>{check.name}</b>
          <span>failed</span>
        </div>
        <p>
          {check.summary ||
            "GitHub says this check failed. Your agent reads its log, reproduces it and fixes it test first."}
        </p>
      </div>
      {isUrl(check.detail) ? (
        <a className="q-link" href={check.detail} target="_blank" rel="noreferrer">
          Read the log
        </a>
      ) : null}
    </li>
  )
}

function GitHubNoticeEntry({
  kind,
  heading,
  body,
  url,
}: {
  kind: string
  heading: string
  body: string
  url: string
}) {
  return (
    <li className="pr-said" data-kind={kind}>
      <span className="pr-av pr-av-bad" aria-hidden="true">
        <WhoMark who="stop" />
      </span>
      <div>
        <div className="pr-said-h">
          <b>{heading}</b>
          <span>github</span>
        </div>
        <p>{body}</p>
      </div>
      <a className="q-link" href={url} target="_blank" rel="noreferrer">
        Open on GitHub
      </a>
    </li>
  )
}

export function buildWaitingEntries(life: PullRequestLife): { key: string; node: ReactNode }[] {
  const w = life.waiting
  const open = life.threads.filter((t) => w.threadIds.includes(t.id))
  const failed = life.checks.filter((c) => c.result === "failed" && !w.left)
  const entries: { key: string; node: ReactNode }[] = [
    ...open.map((thread) => ({
      key: `thread-${thread.id}`,
      node: <ThreadEntry key={`thread-${thread.id}`} thread={thread} url={life.url} />,
    })),
    ...failed.map((check) => ({
      key: `check-${check.name}`,
      node: <FailedCheckEntry key={`check-${check.name}`} check={check} />,
    })),
  ]
  if (w.changes) {
    entries.push({
      key: "changes",
      node: (
        <GitHubNoticeEntry
          key="changes"
          kind="changes"
          heading="Changes were requested"
          body="A reviewer asked for changes without a comment on a line. Open it on GitHub."
          url={life.url}
        />
      ),
    })
  }
  if (w.conflict === true) {
    entries.push({
      key: "conflict",
      node: (
        <GitHubNoticeEntry
          key="conflict"
          kind="conflict"
          heading={`The branch conflicts with ${life.base || "its base"}`}
          body="It cannot merge as it is. Bring the base into the branch and resolve it."
          url={life.url}
        />
      ),
    })
  }
  return entries
}
