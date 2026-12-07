// Scope rendered with Done means' crisp hairline row layout: compact Repository chips when present,
// segmented In scope / Out of scope switcher in the heading, and collapsible NumberedRows (5 shown).

import { CircleCheckIcon, CircleMinusIcon, FolderGit2Icon, SquareDashedIcon } from "lucide-react"
import { useState } from "react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { Segmented } from "../../Segmented.tsx"
import { CommentBlock } from "../../step-page/DocMarkdown.tsx"
import { NumberedRows } from "../../step-page/kit/NumberedRows.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { sectionId } from "../../step-page/sections.ts"
import { IconPart } from "./heads.tsx"
import type { Scope } from "./scope-model.ts"

const REPO_BULLET = /^\*\*Repository:\*\*\s*`?([^`\n]+)`?\s*$/i

function splitRepos(items: readonly string[]): { repos: string[]; points: string[] } {
  const repos: string[] = []
  const points: string[] = []
  for (const item of items) {
    const match = REPO_BULLET.exec(item.trim())
    if (match?.[1]) repos.push(match[1].trim())
    else points.push(item)
  }
  return { repos, points }
}

function shortRepoName(path: string): string {
  const parts = path.replace(/\/+$/, "").split("/")
  return parts.at(-1) || path
}

export function ScopeColumns({
  title,
  scope,
  raw,
  live,
}: {
  title: string
  scope: Scope
  raw: string
  live: StepLive | undefined
}) {
  const { repos, points: inItems } = splitRepos(scope.inScope)
  const outItems = scope.outOfScope
  const [tab, setTab] = useState<"in" | "out">(inItems.length > 0 ? "in" : "out")
  const active = tab === "in" ? inItems : outItems
  const isOut = tab === "out"

  const switcher =
    inItems.length > 0 || outItems.length > 0 ? (
      <Segmented
        value={tab}
        onChange={setTab}
        label="Scope view"
        size="sm"
        options={[
          {
            id: "in" as const,
            label: `In scope (${inItems.length})`,
            icon: <CircleCheckIcon className="size-3.5" aria-hidden="true" />,
          },
          {
            id: "out" as const,
            label: `Out of scope (${outItems.length})`,
            icon: <CircleMinusIcon className="size-3.5" aria-hidden="true" />,
          },
        ]}
      />
    ) : undefined

  return (
    <IconPart id={`${sectionId(title)}-h`} title={title} icon={SquareDashedIcon} aside={switcher}>
      <CommentBlock raw={raw} live={live}>
        <div data-testid="scope">
          {repos.length > 0 ? (
            <div className="mb-2 flex flex-wrap items-center gap-1.5" data-testid="scope-repos">
              {repos.map((repo) => (
                <span
                  key={repo}
                  title={repo}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ql-border)] bg-[var(--ql-surface-2)] px-2.5 py-0.5 font-mono text-xs text-[var(--ql-text-muted)]"
                >
                  <FolderGit2Icon className="size-3 shrink-0" aria-hidden="true" />
                  {shortRepoName(repo)}
                </span>
              ))}
            </div>
          ) : null}
          {active.length > 0 ? (
            <NumberedRows
              testId={isOut ? "scope-out-rows" : "scope-in-rows"}
              shown={5}
              rows={active.map((item, idx) => ({
                key: `${tab}-${idx}-${item.slice(0, 32)}`,
                n: isOut ? (
                  <CircleMinusIcon
                    className="size-3.5 text-[var(--ql-text-muted)]"
                    aria-hidden="true"
                  />
                ) : (
                  idx + 1
                ),
                title: <InlineMarkdown text={item} />,
              }))}
            />
          ) : (
            <p className="bd-quiet">Nothing.</p>
          )}
        </div>
      </CommentBlock>
    </IconPart>
  )
}
