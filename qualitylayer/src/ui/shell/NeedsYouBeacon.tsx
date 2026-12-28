// Top-bar amber beacon with a click-to-jump popover listing every waiting task and question.
// Quiet when nothing waits; unmistakable when any task or question needs the person.

import {
  ArrowUpRightIcon,
  BellRingIcon,
  FileCheck2Icon,
  HelpCircleIcon,
  MessageSquareIcon,
  ShieldCheckIcon,
  TerminalIcon,
} from "lucide-react"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ago } from "../hooks.ts"
import type { ForYouItem } from "../model.ts"
import { useNeedsYouInbox } from "./needs-you-count.tsx"
import "./needs-you-beacon.css"

function itemMeta(item: ForYouItem) {
  if (item.agentIssue) return { Icon: TerminalIcon, reason: item.agentIssue.reason }
  const label = item.action.label
  if (/answer|question/i.test(label)) return { Icon: MessageSquareIcon, reason: label }
  if (/approve|plan/i.test(label)) return { Icon: FileCheck2Icon, reason: label }
  if (/review|verify|ship/i.test(label)) return { Icon: ShieldCheckIcon, reason: label }
  return { Icon: HelpCircleIcon, reason: label || "Needs you" }
}

export function NeedsYouBeacon() {
  const { count, items, questions, onJump, onOpenHome } = useNeedsYouInbox()
  const [open, setOpen] = useState(false)
  const openQuestions = questions.filter(
    (entry): entry is typeof entry & { question: NonNullable<typeof entry.question> } =>
      entry.question !== null,
  )
  const total = Math.max(count, items.length + openQuestions.length)
  if (total === 0) return null
  const now = Date.now()

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="ql-beacon-btn"
            data-testid="needs-you-beacon"
            aria-label={`${total} waiting — Needs you`}
          />
        }
      >
        <span className="ql-beacon-dot" aria-hidden="true" />
        <BellRingIcon className="ql-beacon-ic" size={13} aria-hidden="true" />
        <span className="ql-beacon-label">Needs you</span>
        <span className="ql-beacon-count">{total}</span>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={12}
        className="ql-beacon-popover"
        data-testid="needs-you-popover"
        aria-label="Tasks needing your attention"
      >
        <div className="ql-beacon-head">
          <span className="ql-beacon-head-title">
            <span className="ql-beacon-dot" aria-hidden="true" />
            Needs you
            <span className="ql-beacon-head-count">{total}</span>
          </span>
          {onOpenHome ? (
            <button
              type="button"
              className="ql-beacon-home"
              onClick={() => {
                setOpen(false)
                onOpenHome()
              }}
            >
              Inbox
              <ArrowUpRightIcon size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <ul className="ql-beacon-list">
          {items.map((item) => {
            const { Icon, reason } = itemMeta(item)
            const age = ago(item.since, now)
            return (
              <li key={item.key} className="ql-beacon-item">
                <button
                  type="button"
                  className="ql-beacon-row"
                  data-testid="needs-you-beacon-item"
                  onClick={() => {
                    setOpen(false)
                    onJump(item)
                  }}
                >
                  <Icon className="ql-beacon-row-ic" size={14} aria-hidden="true" />
                  <span className="ql-beacon-row-body">
                    <span className="ql-beacon-row-title">{item.title}</span>
                    <span className="ql-beacon-row-meta">
                      <span className="ql-beacon-row-reason">{reason}</span>
                      {item.own.task.projectName ? <span>{item.own.task.projectName}</span> : null}
                      {age ? <span>{age}</span> : null}
                    </span>
                  </span>
                  <ArrowUpRightIcon className="ql-beacon-row-go" size={13} aria-hidden="true" />
                </button>
              </li>
            )
          })}
          {openQuestions.map((entry) => (
            <li key={`${entry.project.id}:${entry.question.number}`} className="ql-beacon-item">
              <button
                type="button"
                className="ql-beacon-row"
                data-testid="needs-you-beacon-question"
                onClick={() => {
                  setOpen(false)
                  onOpenHome?.()
                }}
              >
                <MessageSquareIcon className="ql-beacon-row-ic" size={14} aria-hidden="true" />
                <span className="ql-beacon-row-body">
                  <span className="ql-beacon-row-title">{entry.question.question}</span>
                  <span className="ql-beacon-row-meta">
                    <span className="ql-beacon-row-reason">Question {entry.question.number}</span>
                    <span>{entry.project.name}</span>
                  </span>
                </span>
                <ArrowUpRightIcon className="ql-beacon-row-go" size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
