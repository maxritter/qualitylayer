// "View the change" in the header of an approved task: what git says changed between the commit
// the person approved and the head waiting for Approve change, whoever made the commits. It reads
// the server's own diff, never the build receipts, so nothing the header approves is out of sight.

import { cn } from "cn"
import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { scrollStop } from "@/components/ui/scroll-stop"
import type { LandingCommit } from "../../../core/ship/landing.ts"
import type { Api } from "../../api.ts"
import { parseDiff } from "../../parse-diff.ts"

type Diff = Awaited<ReturnType<Api["landingDiff"]>>
type Loaded = { diff: Diff } | { error: string } | null

/** A commit, or the checkout itself for files no commit holds yet. */
const short = (id: string) => (id.startsWith("files:") ? "not committed" : id.slice(0, 7))

function Patch({ patch }: { patch: string }) {
  return (
    <section
      className="min-h-0 overflow-auto rounded-lg border border-line bg-sunken py-1"
      ref={scrollStop}
      aria-label="The patch"
      data-testid="landing-diff-patch"
    >
      {parseDiff(patch).map((file, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: files of one patch are positional
        <div key={at} className="pb-2">
          <div className="border-b border-line px-3.5 py-1.5 font-mono text-xs text-muted-foreground">
            {file.path}
          </div>
          {file.lines.map((line, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are positional
              key={index}
              className={cn(
                "block px-3.5 font-mono text-[12.5px] leading-[1.7] whitespace-pre",
                line.kind === "add" && "bg-mint-soft",
                line.kind === "del" && "bg-coral-soft",
                line.kind === "hunk" && "bg-surface text-muted-foreground",
              )}
              data-kind={line.kind}
            >
              {line.text === "" ? " " : line.text}
            </span>
          ))}
        </div>
      ))}
    </section>
  )
}

type BodyProps = {
  taskId: string
  api: Api
  /** Told the head whose change stands here, once it does; the same function each time. */
  onShown?: (head: string) => void
}

function Body({ taskId, api, onShown }: BodyProps) {
  const [loaded, setLoaded] = useState<Loaded>(null)
  useEffect(() => {
    let current = true
    api
      .landingDiff(taskId)
      .then((diff) => {
        if (current) {
          setLoaded({ diff })
          onShown?.(diff.to)
        }
      })
      .catch(
        (cause: unknown) =>
          current &&
          setLoaded({
            error: cause instanceof Error ? cause.message : "Could not read the changes.",
          }),
      )
    return () => {
      current = false
    }
  }, [api, taskId, onShown])
  if (loaded === null) return <p className="text-muted-foreground">Reading the changes…</p>
  if ("error" in loaded)
    return (
      <p role="alert" className="text-danger">
        {loaded.error}
      </p>
    )
  const { diff } = loaded
  if (diff.files.length === 0)
    return <p className="text-muted-foreground">Nothing differs from what you approved.</p>
  return (
    <>
      <code className="text-xs text-muted-foreground">
        {short(diff.from)}..{short(diff.to)}
      </code>
      <ul className="m-0 grid list-none gap-0.5 p-0 text-xs" data-testid="landing-diff-files">
        {diff.files.map((file) => (
          <li key={file.path} className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 break-all font-mono">{file.path}</span>
            <span className="shrink-0 tabular-nums">
              <span className="text-[color:var(--ql-check)]">+{file.added}</span>{" "}
              <span className="text-danger">−{file.removed}</span>
            </span>
          </li>
        ))}
      </ul>
      {diff.truncated ? (
        <p className="text-xs text-muted-foreground">Showing the first 400 KB</p>
      ) : null}
      <Patch patch={diff.patch} />
    </>
  )
}

/** The commits made since, newest first: whose work the diff below adds up. */
function Commits({ commits }: { commits: readonly LandingCommit[] }) {
  if (commits.length === 0) return null
  return (
    <ul className="m-0 grid list-none gap-0.5 p-0 text-[13px]" data-testid="landing-since">
      {commits.map((commit) => (
        <li key={commit.sha} className="min-w-0 break-words">
          <code className="text-xs text-muted-foreground">{commit.sha.slice(0, 7)}</code>{" "}
          {commit.subject}
        </li>
      ))}
    </ul>
  )
}

export function LandingDiffDialog({
  taskId,
  api,
  commits = [],
  open,
  onOpenChange,
  onShown,
}: BodyProps & {
  commits?: readonly LandingCommit[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-3xl"
        aria-label="Changes since your approval"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>Changes since your approval</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-3 overflow-hidden">
          <Commits commits={commits} />
          <Body taskId={taskId} api={api} onShown={onShown} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
