// Draft comment saving and in-demo line replies for the demo API (api.ts).

import { ANSWER_KINDS, type Item, openCount } from "../../core/items.ts"
import { needsOf } from "../../core/needs.ts"
import type { Api, Comment, TaskDetail } from "../api.ts"
import { clone } from "./api-config.ts"

export function answerInDemo(task: TaskDetail, id: string, onChange: () => void): void {
  const set = (patch: Partial<Comment>) => {
    task.comments = task.comments.map((c) => (c.id === id ? { ...c, ...patch } : c))
    onChange()
  }
  setTimeout(() => set({ delivered: true, pickedAt: Date.now(), answeredBy: "session" }), 400)
  setTimeout(
    () =>
      set({
        answer:
          "The key comes from the order's saved attempt, so every retry sends the same one. A new key is made only after the bank declined the card.",
        answered: Date.now(),
      }),
    2600,
  )
}

type CommentDraft = Parameters<Api["putComments"]>[2][number]

function buildDraftComment(
  doc: string,
  d: CommentDraft,
  index: number,
  isAnswer: boolean,
): Comment {
  const hasAnchorAsk = doc === "final" && d.anchor !== undefined && d.ask !== undefined
  return {
    id: d.id ?? `demo-${Date.now()}-${index}`,
    doc,
    quote: d.quote,
    remark: d.remark,
    created: Date.now(),
    ...(doc === "final" && d.anchor !== undefined ? { anchor: d.anchor } : {}),
    ...(hasAnchorAsk
      ? {
          ask: d.ask,
          ...(d.ask === "replace" && d.replace !== undefined ? { replace: d.replace } : {}),
        }
      : {}),
    ...(d.item !== undefined ? { item: d.item } : {}),
    ...(d.item !== undefined && d.pin !== undefined ? { pin: d.pin } : {}),
    ...(isAnswer ? { kind: d.kind } : {}),
    ...(isAnswer && d.seen !== undefined ? { seen: d.seen } : {}),
  }
}

function applyConfirmItems(items: Item[], confirms: Map<string | undefined, Comment>): Item[] {
  return items.map((item) => {
    const receipt = confirms.get(item.id)
    if (
      item.kind === "confirm" &&
      receipt &&
      (item.digest === undefined || receipt.seen === item.digest)
    ) {
      return {
        ...item,
        state: "chosen",
        updated: false,
        answer: {
          kind: "confirm",
          at: receipt.created,
          ...(receipt.remark ? { note: receipt.remark } : {}),
        },
      }
    }
    return item.children ? { ...item, children: applyConfirmItems(item.children, confirms) } : item
  })
}

export function savePutComments(
  task: TaskDetail,
  doc: string,
  drafts: Parameters<Api["putComments"]>[2],
  onChange: () => void,
): Comment[] {
  const kept = task.comments.filter(
    (c) => c.doc !== doc || c.delivered || c.build || c.source !== undefined,
  )
  const next: Comment[] = []
  const answered = new Map<string, number>()
  for (const d of drafts) {
    const isAnswer =
      d.item !== undefined &&
      d.kind !== undefined &&
      (ANSWER_KINDS as readonly string[]).includes(d.kind)
    if (d.remark.trim() === "" && !isAnswer) continue
    const comment = buildDraftComment(doc, d, next.length, isAnswer)
    const same = isAnswer && d.item !== undefined ? answered.get(d.item) : undefined
    if (same !== undefined) next[same] = comment
    else {
      if (isAnswer && d.item !== undefined) answered.set(d.item, next.length)
      next.push(comment)
    }
  }
  task.comments = [...kept, ...next]
  const confirms = new Map(
    next
      .filter((comment) => comment.kind === "confirm" && comment.item)
      .map((comment) => [comment.item, comment]),
  )
  task.items = applyConfirmItems(task.items ?? [], confirms)
  task.openItems = openCount(task.items)
  task.needs = needsOf(task.items)
  for (const c of next) if (c.ask === "question") answerInDemo(task, c.id, onChange)
  onChange()
  return clone(task.comments)
}
