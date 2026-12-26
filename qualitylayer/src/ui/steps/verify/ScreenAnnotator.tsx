import { sendPins, useScreenDraft } from "./review-drafts.ts"
// Verify built-screen click-to-pin visual annotation overlay & side-by-side Round compare.

import { type MouseEvent, type ReactNode, useState } from "react"
import type { WalkScreen } from "../../../core/review/screen-pairs.ts"
import { VerifyAnnotationTray, type VerifyPin } from "./ScreenAnnotatorTray.tsx"
import "./screen-annotator.css"

export function SideBySideCompare({
  leftLabel,
  leftSrc,
  rightLabel,
  rightSrc,
  name,
}: {
  leftLabel: string
  leftSrc: string
  rightLabel: string
  rightSrc: string
  name: string
}) {
  return (
    <div className="rvw-sbs" data-testid="screen-side-by-side">
      <figure className="rvw-sbs-card m-0">
        <figcaption className="rvw-sbs-head">
          <span>{leftLabel}</span>
        </figcaption>
        <img src={leftSrc} alt={`${leftLabel} ${name}`} />
      </figure>
      <figure className="rvw-sbs-card m-0">
        <figcaption className="rvw-sbs-head">
          <span>{rightLabel}</span>
        </figcaption>
        <img src={rightSrc} alt={`${rightLabel} ${name}`} />
      </figure>
    </div>
  )
}

export function roundPairOf(
  screen: WalkScreen,
): { leftLabel: string; leftSrc: string; rightLabel: string; rightSrc: string } | null {
  const rounds = screen.rounds ?? []
  if (rounds.length >= 2) {
    const prev = rounds[rounds.length - 2]
    const curr = rounds[rounds.length - 1]
    if (prev && curr) {
      return {
        leftLabel: `Round ${prev.round}`,
        leftSrc: prev.built,
        rightLabel: `Round ${curr.round} (current)`,
        rightSrc: curr.built,
      }
    }
  }
  if (screen.image && screen.built) {
    return {
      leftLabel: "Designed",
      leftSrc: screen.image,
      rightLabel: "Built",
      rightSrc: screen.built,
    }
  }
  return null
}

function PinMarkers({
  pins,
  activeNum,
  onSelect,
}: {
  pins: readonly VerifyPin[]
  activeNum: number | null
  onSelect: (num: number) => void
}) {
  return (
    <>
      {pins.map((pin) => (
        <button
          key={pin.num}
          type="button"
          className="rvw-ann-pin"
          style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
          aria-label={`Pin ${pin.num}: ${pin.note}`}
          aria-pressed={activeNum === pin.num}
          onClick={(ev) => {
            ev.stopPropagation()
            onSelect(pin.num)
          }}
        >
          {pin.num}
        </button>
      ))}
    </>
  )
}

function clickPercent(event: MouseEvent<HTMLElement>): { x: number; y: number } | null {
  const rect = event.currentTarget.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)))
  return {
    x: clamp(((event.clientX - rect.left) / rect.width) * 100),
    y: clamp(((event.clientY - rect.top) / rect.height) * 100),
  }
}

type ScreenIdentity = {
  taskId?: string
  screenName: string
  round?: number
  onSubmitted?: () => void
  capture?: string
  correctionContext?: string
}

function useVerifyPins({
  taskId,
  screenName,
  round,
  onSubmitted,
  capture,
  correctionContext,
}: ScreenIdentity) {
  const { key, draft, update } = useScreenDraft(
    taskId ?? "",
    screenName,
    round,
    capture,
    correctionContext,
  )
  const { pins, draftPos, draftText, sending } = draft
  const setDraftPos = (pos: typeof draftPos) => update({ draftPos: pos, draftText: "" })
  const setDraftText = (text: string) => update({ draftText: text })
  const [activeNum, setActiveNum] = useState<number | null>(null)

  const [status, setStatus] = useState<string | null>(null)

  const addDraftPin = () => {
    const note = draftText.trim()
    if (!draftPos || note === "") return
    const num = (pins.at(-1)?.num ?? 0) + 1
    update({
      pins: [...pins, { num, x: draftPos.x, y: draftPos.y, note }],
      draftPos: null,
      draftText: "",
    })
    setActiveNum(num)
  }

  const sendBatch = async () => {
    if (!taskId || pins.length === 0 || sending) return

    setStatus(null)
    try {
      const wake = await sendPins(taskId, key)
      setStatus(
        wake?.status === "delivered"
          ? "Feedback sent."
          : wake?.status === "queued-for-external"
            ? "Feedback saved. It will reach the task owner when they reconnect."
            : "Feedback saved for the task owner.",
      )
      onSubmitted?.()
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Could not send annotations.")
    }
  }

  return {
    pins,
    draftPos,
    draftText,
    activeNum,
    sending,
    status,
    setDraftPos,
    setDraftText,
    setActiveNum,
    setStatus,
    addDraftPin,
    removePin: (num: number) => {
      update({ pins: pins.filter((p) => p.num !== num) })
      if (activeNum === num) setActiveNum(null)
    },
    sendBatch,
  }
}

export function BuiltScreenAnnotator({
  taskId,
  screenName,
  armed,
  round,
  onSubmitted,
  children,
  capture,
  correctionContext,
  visible = true,
}: ScreenIdentity & {
  armed: boolean
  children: ReactNode
  visible?: boolean
}) {
  const s = useVerifyPins({ taskId, screenName, round, onSubmitted, capture, correctionContext })
  const handleStageClick = (event: MouseEvent<HTMLButtonElement>) => {
    const pos = armed ? clickPercent(event) : null
    if (!pos) return
    if (s.draftText.trim()) return
    s.setDraftPos(pos)

    s.setStatus(null)
  }
  const count = s.pins.length + Number(Boolean(s.draftText.trim()))
  const showTray = armed || s.pins.length > 0 || s.draftPos !== null || s.status !== null
  return (
    <div>
      {count ? (
        <span className="text-xs text-muted-foreground">
          {count} unsent {count === 1 ? "pin" : "pins"}
        </span>
      ) : null}
      {visible ? (
        <div
          className="rvw-ann-wrap"
          data-armed={armed ? "true" : "false"}
          data-testid="verify-screen-annotator"
        >
          {children}
          {armed ? (
            <button
              type="button"
              className="rvw-ann-overlay"
              aria-label={`Place annotation pin on ${screenName}`}
              data-testid="verify-screen-annotator-overlay"
              onClick={handleStageClick}
            />
          ) : null}
          <PinMarkers pins={s.pins} activeNum={s.activeNum} onSelect={s.setActiveNum} />
        </div>
      ) : (
        children
      )}
      {visible && showTray ? (
        <VerifyAnnotationTray
          armed={armed}
          pins={s.pins}
          draftPos={s.draftPos}
          draftText={s.draftText}
          sending={s.sending}
          status={s.status}
          canSend={Boolean(taskId)}
          onDraftText={s.setDraftText}
          onAddDraft={s.addDraftPin}
          onCancelDraft={() => s.setDraftPos(null)}
          onRemovePin={s.removePin}
          onSend={() => void s.sendBatch()}
        />
      ) : null}
    </div>
  )
}
