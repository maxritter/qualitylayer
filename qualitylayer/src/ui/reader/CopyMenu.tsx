// The Copy menu in a document's header, and the same rows in a task's ⋯ menu: formatted for Confluence,
// Google Docs, Notion or Word (diagrams and mockups as images), or as Markdown for Jira, GitHub or
// Linear. The menu asks the browser what it can copy, never a list of browsers.

import { cn } from "cn"
import {
  BotIcon,
  ChevronDownIcon,
  CopyIcon,
  FileTextIcon,
  FolderIcon,
  HashIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { CutText } from "@/components/ui/cut-text"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { FlowStepId } from "../../core/flow.ts"
import { writeClipboardText } from "../clipboard.ts"
import { BarMenu } from "../shell/bar-slots.tsx"
import {
  type Formatted,
  forAgentMarkdown,
  type Rasterise,
  toFormatted,
  toMarkdown,
} from "./copy-out.ts"
import type { PlainBlock } from "./DocReader.tsx"
import type { Renderer } from "./MermaidBlock.tsx"

type Props = {
  /** The document without its frontmatter, and the same document as blocks. */
  body: string
  blocks: PlainBlock[]
  theme: string
  renderMermaid: Renderer
  loadArtifact: (name: string) => Promise<string>
  rasterise: Rasterise
  /**
   * The prompt that starts the build in any agent (the command that continues the approved task
   * through the CLI); offered once the Plan is approved.
   */
  forAgent?: string
  /** Copies the file's full path. */
  copyPath?: () => void
  /**
   * A Plan: the Markdown copy says its images stay links and that `plan export` writes the files,
   * so nobody expects a clipboard to carry local pictures into another service.
   */
  planExport?: boolean
  /** Shown beside the path in Copy path: the file's name. */
  pathHint?: string
  /** The trigger says "Copy" in words (a report's title row); the Reader's bar keeps the icon alone. */
  labelled?: boolean
  /** On a page of a task its rows stand in that task's ⋯ menu; elsewhere it has a button of its own. */
  inBar?: boolean
  /**
   * A step file with an agents' file: Copy for an agent gives `body` (the step file as Markdown),
   * then that file, read when the item is chosen. `body` is already the document that reads on its own.
   */
  agents?: {
    step: FlowStepId
    load: () => Promise<string>
    loadChecks?: () => Promise<string | null>
  }
  prepareBlocks?: () => Promise<PlainBlock[]>
  prepareFormatted?: () => Promise<Formatted>
}

/** One menu item: its icon, what it does and what it copies in a muted line under it. */
function Item({
  icon,
  title,
  hint,
  mono = false,
  onClick,
  testId,
}: {
  icon: ReactNode
  title: string
  hint: string
  mono?: boolean
  onClick: () => void
  testId?: string
}) {
  return (
    <DropdownMenuItem
      data-testid={testId}
      className="items-start gap-2.5 [&>svg]:mt-0.5 [&>svg]:text-dim"
      onClick={onClick}
    >
      {icon}
      <span className="grid min-w-0">
        <b className="font-medium">{title}</b>
        <CutText className={cn("max-w-full text-xs text-muted-foreground", mono && "font-mono")}>
          {hint}
        </CutText>
      </span>
    </DropdownMenuItem>
  )
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

function copied({ diagrams, mockups, lines }: Formatted): string {
  const parts = [
    ...(diagrams + mockups > 0
      ? [`Copied with ${plural(diagrams, "diagram")} and ${plural(mockups, "mockup")}`]
      : ["Copied"]),
    ...(lines > 0 ? [`${plural(lines, "mockup")} as a line`] : []),
  ]
  return `${parts.join("; ")}. Paste it into your page.`
}

async function copyForAgentDocument(
  body: string,
  agents: NonNullable<Props["agents"]>,
  writeText: (text: string, said: string) => Promise<void>,
): Promise<void> {
  const joined = Promise.all([agents.load(), agents.loadChecks?.()]).then(([file, checks]) =>
    forAgentMarkdown(toMarkdown(body), agents.step, file, checks),
  )
  void joined.catch(() => {})
  const written = await writeClipboardText(joined).then(
    (ok) => ({ ok }),
    (cause: unknown) => ({ cause }),
  )
  if ("cause" in written) {
    toast.error(
      `Not copied: the agents' file could not be read (${written.cause instanceof Error ? written.cause.message : String(written.cause)})`,
    )
    return
  }
  const doneMsg = "Copied the step file and its agents' file. Give it to your agent."
  if (written.ok) toast.success(doneMsg)
  else await writeText(await joined, doneMsg)
}

function copyFormattedDocument(
  props: Pick<
    Props,
    | "body"
    | "blocks"
    | "theme"
    | "renderMermaid"
    | "loadArtifact"
    | "rasterise"
    | "prepareBlocks"
    | "prepareFormatted"
  >,
  writeText: (text: string, said: string) => Promise<void>,
): void {
  const {
    body,
    blocks,
    theme,
    renderMermaid,
    loadArtifact,
    rasterise,
    prepareBlocks,
    prepareFormatted,
  } = props
  const markdown = toMarkdown(body, true)
  const made = prepareFormatted
    ? prepareFormatted()
    : (prepareBlocks ? prepareBlocks() : Promise.resolve(blocks)).then((prepared) =>
        toFormatted(prepared, { theme, renderMermaid, loadArtifact, rasterise }),
      )
  const html = made.then((m) => new Blob([m.html], { type: "text/html" }))
  void html.catch(() => {})
  const fallback = async () => {
    try {
      await made
    } catch (cause) {
      toast.error(
        cause instanceof Error ? cause.message : "The pictures could not be prepared. Try again.",
      )
      return
    }
    await writeText(markdown, "The browser refused formatted copy: copied as Markdown instead.")
  }
  try {
    const item = new ClipboardItem({
      "text/html": html,
      "text/plain": new Blob([markdown], { type: "text/plain" }),
    })
    void Promise.resolve(navigator.clipboard.write([item]))
      .then(async () => toast.success(copied(await made)), fallback)
      .catch(fallback)
  } catch {
    void fallback()
  }
}

function CopyFallbackDialog({ text, onClose }: { text: string | null; onClose: () => void }) {
  return (
    <Dialog
      open={text !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy unavailable</DialogTitle>
          <DialogDescription>
            Select and copy this text. It is the exact export the clipboard could not accept.
          </DialogDescription>
        </DialogHeader>
        <textarea
          aria-label="Text to copy"
          readOnly
          value={text ?? ""}
          rows={12}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full resize-y rounded-md border border-input bg-transparent p-3 font-mono text-sm"
        />
      </DialogContent>
    </Dialog>
  )
}

type Write = (text: string, said: string) => Promise<void>

/** What can be copied, one row each. */
function CopyRows({ props, write: writeText }: { props: Props; write: Write }) {
  const { body, forAgent, copyPath, planExport = false, pathHint, agents } = props
  const canFormat =
    typeof ClipboardItem !== "undefined" && ClipboardItem.supports?.("text/html") === true
  return (
    <>
      <Item
        testId="copy-markdown"
        icon={<HashIcon aria-hidden="true" />}
        title="Copy as Markdown"
        hint={
          planExport
            ? "Jira, GitHub, Linear · names only; plan export writes picture files"
            : "Jira, GitHub, Linear"
        }
        onClick={() =>
          void writeText(toMarkdown(body, true), "Copied as Markdown. Paste it into your page.")
        }
      />
      {canFormat ? (
        <Item
          icon={<FileTextIcon aria-hidden="true" />}
          title="Copy formatted"
          hint="Confluence, Docs, Notion, Word · pictures included"
          onClick={() => copyFormattedDocument(props, writeText)}
        />
      ) : null}
      {agents !== undefined ? (
        <Item
          testId="copy-for-agent"
          icon={<BotIcon aria-hidden="true" />}
          title="Copy for an agent"
          hint={
            agents.loadChecks
              ? "The step, agent notes and checks"
              : "The step file, then its agents' file"
          }
          onClick={() => void copyForAgentDocument(body, agents, writeText)}
        />
      ) : null}
      {forAgent !== undefined ? (
        <Item
          icon={<SquareTerminalIcon aria-hidden="true" />}
          title="For another agent"
          hint="A prompt that starts the build in any agent"
          onClick={() => void writeText(forAgent, "Copied. Give it to your agent.")}
        />
      ) : null}
      {copyPath !== undefined ? <DropdownMenuSeparator /> : null}
      {copyPath !== undefined ? (
        <Item
          icon={<FolderIcon aria-hidden="true" />}
          title="Copy path"
          hint={pathHint ?? "The file's full path on this computer"}
          mono={pathHint !== undefined}
          onClick={copyPath}
        />
      ) : null}
    </>
  )
}

function CopyAs({ props, write }: { props: Props; write: Write }) {
  return (
    <BarMenu id="copy">
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="copy-menu">
          <CopyIcon aria-hidden="true" />
          Copy as
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-80">
          <CopyRows props={props} write={write} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </BarMenu>
  )
}

export function CopyMenu(props: Props) {
  const [fallback, setFallback] = useState<string | null>(null)
  const writeText = async (text: string, said: string) => {
    if (await writeClipboardText(text).catch(() => false)) toast.success(said)
    else {
      setFallback(text)
      toast.error("Copy failed: select the text instead")
    }
  }
  if (props.inBar)
    return (
      <>
        <CopyAs props={props} write={writeText} />
        <CopyFallbackDialog text={fallback} onClose={() => setFallback(null)} />
      </>
    )
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              className="text-muted-foreground"
              aria-label="Copy document"
              title="Copy the document"
              data-testid="copy-menu"
            />
          }
        >
          <CopyIcon aria-hidden="true" />
          {props.labelled ? "Copy" : null}
          <ChevronDownIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80">
          <CopyRows props={props} write={writeText} />
        </DropdownMenuContent>
      </DropdownMenu>
      <CopyFallbackDialog text={fallback} onClose={() => setFallback(null)} />
    </>
  )
}
