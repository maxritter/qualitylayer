// What goes out, one line each beside the text (GoesOut) and in full in its place once chosen (Shown):
// the files by folder, the commits under them, the files that stay, and the commit's message.

import {
  FileDiffIcon,
  FileIcon,
  FileMinusIcon,
  FilePlusIcon,
  FileTextIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  HistoryIcon,
} from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { plural } from "../../../timeline/parts.tsx"
import { GrowField } from "./GrowField.tsx"

export type Shown = "text" | "files" | "message" | "commits" | "others"

type File = Pick<PublishFacts["files"][number], "path"> & {
  status?: PublishFacts["files"][number]["status"]
}

const FILE = {
  added: { icon: FilePlusIcon, word: "new" },
  changed: { icon: FileTextIcon, word: "" },
  deleted: { icon: FileMinusIcon, word: "deleted" },
} as const

/** The files under the folder they are in, in the order they came. */
function byFolder(files: File[]): [folder: string, files: File[]][] {
  const folders = new Map<string, File[]>()
  for (const file of files) {
    const folder = file.path.replace(/\/$/, "").split("/").slice(0, -1).join("/")
    folders.set(folder, [...(folders.get(folder) ?? []), file])
  }
  return [...folders]
}

function Files({ files }: { files: File[] }) {
  return (
    <div className="cpr-files" data-testid="cpr-files">
      {byFolder(files).map(([folder, inside]) => (
        <section key={folder} aria-label={folder || "Top folder"}>
          {folder ? <h3>{folder}/</h3> : null}
          <ul>
            {inside.map(({ path, status = "changed" }) => {
              const { icon: Icon, word } = FILE[status]
              return (
                <li key={path} data-status={status} title={path}>
                  <Icon size={13} aria-hidden="true" />
                  <code>{folder ? path.slice(folder.length + 1) : path}</code>
                  {word ? <small>{word}</small> : null}
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}

export function Commits({ commits }: { commits: PublishFacts["commits"] }) {
  return (
    <ul className="cpr-commits">
      {commits.map(({ sha, subject }) => (
        <li key={sha}>
          <code>{sha.slice(0, 7)}</code>
          <span>{subject}</span>
        </li>
      ))}
    </ul>
  )
}

/** "12 new, 3 deleted"; nothing when every file was there before and still is. */
function newAndGone(files: PublishFacts["files"]): string {
  const count = (status: string) => files.filter((file) => file.status === status).length
  const [added, deleted] = [count("added"), count("deleted")]
  return [added > 0 ? `${added} new` : "", deleted > 0 ? `${deleted} deleted` : ""]
    .filter(Boolean)
    .join(", ")
}

/** The message's first line where it is not the title, which stands beside it already. */
function messageNote(message: string, title: string): string {
  const first = message.trim().split("\n")[0] ?? ""
  return first === title.trim() ? "" : first
}

type Row = { id: Shown; icon: ReactNode; label: string; note?: string }

function rowsOf(facts: PublishFacts, message: string, title: string): Row[] {
  const { files, commits, others } = facts
  const row = (id: Shown, Icon: typeof FileIcon, label: string, note = ""): Row => ({
    id,
    icon: <Icon size={14} aria-hidden="true" />,
    label,
    ...(note ? { note } : {}),
  })
  const waiting = files.length > 0
  return [
    row("text", GitPullRequestIcon, "Title and description"),
    ...(waiting
      ? [
          row("files", FileDiffIcon, plural(files.length, "file"), newAndGone(files)),
          row("message", GitCommitHorizontalIcon, "Commit message", messageNote(message, title)),
        ]
      : []),
    ...(commits.length > 0
      ? [
          row(
            "commits",
            HistoryIcon,
            plural(commits.length, waiting ? "earlier commit" : "commit"),
            waiting ? "go out too" : "",
          ),
        ]
      : []),
    ...(others.length > 0
      ? [row("others", FileIcon, plural(others.length, "other file"), "not included")]
      : []),
  ]
}

/** One line for everything that goes out, and which of it the large side shows. */
export function GoesOut({
  facts,
  message,
  title,
  shown,
  onShow,
}: {
  facts: PublishFacts
  message: string
  title: string
  shown: Shown
  onShow: (shown: Shown) => void
}): ReactElement {
  return (
    <nav className="cpr-out" aria-label="What goes out">
      {rowsOf(facts, message, title).map(({ id, icon, label, note }) => (
        <button
          key={id}
          type="button"
          aria-current={shown === id}
          data-testid={`cpr-show-${id}`}
          onClick={() => onShow(id)}
        >
          {icon}
          <span>{label}</span>
          {note ? <small title={note}>{note}</small> : null}
        </button>
      ))}
    </nav>
  )
}

/** The files, commits or message in the place of the text, with all the room it has. */
export function InFull({
  shown,
  facts,
  message,
  onMessage,
  disabled,
}: {
  shown: Exclude<Shown, "text">
  facts: PublishFacts
  message: string
  onMessage: (text: string) => void
  disabled: boolean
}): ReactElement {
  if (shown === "message")
    return (
      <section className="cpr-full">
        <GrowField
          className="cpr-input cpr-mono cpr-message"
          aria-label="Commit message"
          data-testid="cpr-message"
          value={message}
          disabled={disabled}
          onValue={onMessage}
        />
      </section>
    )
  const lists = {
    files: ["Files to commit", <Files key="files" files={facts.files} />],
    commits: ["Commits", <Commits key="commits" commits={facts.commits} />],
    others: [
      "Files that stay as they are",
      <Files key="others" files={facts.others.map((path) => ({ path }))} />,
    ],
  } as const
  const [label, list] = lists[shown]
  return (
    <section className="cpr-full" aria-label={label} ref={scrollStop}>
      {list}
    </section>
  )
}
