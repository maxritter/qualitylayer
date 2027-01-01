import { Lightbulb, RotateCcw, X } from "lucide-react"
import { type RefObject, useRef, useState } from "react"
import type { BoardCard } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import { projectFacts } from "../sidebar/project-model.ts"
import { agentGap } from "./agent-words.ts"
import { AgentRequest, AskAgentButton } from "./ask.tsx"
import { BoardButton, CARD_ICONS } from "./BoardParts.tsx"
import { CardActions } from "./CardActions.tsx"
import { AddContext, EvidenceList } from "./CardDialogContext.tsx"
import { CardFields } from "./CardDialogFields.tsx"
import { CardMenu, cardHeading, DiscardBar, EditFooter, TaskSummary } from "./CardDialogParts.tsx"
import { addedWords } from "./CardMarks.tsx"
import { editHint, remoteStartBlocked } from "./card-draft.ts"
import { partsOf } from "./large-change.ts"
import { PartRows } from "./PartRows.tsx"
import { agentName } from "./presentation.ts"
import { RemoteTargetPreflight } from "./RemoteTargetPreflight.tsx"
import { openTarget, taskTarget } from "./task-target.ts"
import { type CardDialogProps, type CardEditorState, useCardEditor } from "./use-card-editor.ts"

type EditorProps = { dialog: CardDialogProps; editor: CardEditorState }

function CardTitle({ editor }: { editor: CardEditorState }) {
  const { draft, edit, editable, titleField, save } = editor
  if (!editable) return <h3 className="bb-title-readonly">{draft.title}</h3>
  return (
    <textarea
      className="bb-title-field"
      ref={titleField}
      aria-label="Outcome"
      placeholder="What should change?"
      maxLength={200}
      rows={1}
      value={draft.title}
      onChange={(event) => edit({ title: event.target.value.replace(/[\r\n]+/g, " ") })}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault()
          save()
        }
      }}
      required
    />
  )
}

/** Where and how the card runs: fields while it can be edited, facts once it has a task. */
function CardRun({ dialog, editor }: EditorProps) {
  const { card, board, project, busy, targets, go, onSaveCheckout } = dialog
  const { draft, edit, editable, where, factory, leave } = editor
  if (!editable)
    return (
      card && (
        <TaskSummary
          card={card}
          machineName={where.running?.name ?? card.remote?.machine ?? card.machine}
        />
      )
    )
  return (
    <>
      <CardFields
        draft={draft}
        edit={edit}
        card={card}
        cards={board.cards}
        busy={busy}
        machines={where.machines}
        showMachine={where.showRow}
        localAgents={targets?.local.agents ?? board.agents ?? []}
        board={draft.machine ? undefined : board}
        agents={where.agents}
        factory={factory}
      />
      {where.showRow && where.selected && (
        <RemoteTargetPreflight
          project={project}
          target={where.selected}
          branch={draft.branch}
          onBranch={(branch) => edit({ branch })}
          allowOriginBehind={draft.allowOriginBehind}
          onAllowOriginBehind={(allowOriginBehind) => edit({ allowOriginBehind })}
          onSaveCheckout={onSaveCheckout}
          onOpenMachines={() => leave(() => go({ view: "settings", tab: "machines" }))}
        />
      )}
    </>
  )
}

/** The parts of a large change: a click opens the part's task, or its card while it has none. */
function CardParts({ dialog, editor }: EditorProps) {
  const { board, card, project, go } = dialog
  const parts = card ? partsOf(board, card.id) : []
  const open = (part: BoardCard) =>
    editor.leave(() => {
      const target = taskTarget(part)
      if (target) openTarget(target, go)
      else go({ view: "board", project, card: part.id })
    })
  return <PartRows full parts={{ board, cards: parts, open }} />
}

function CardEvidence({ dialog, editor }: EditorProps) {
  const { board, project, go } = dialog
  const { draft, edit, editable, pending, leave } = editor
  const { context } = draft
  return (
    <>
      <EvidenceList
        context={context}
        sources={board.sources}
        project={project}
        go={(route) => leave(() => go(route))}
        remove={
          editable ? (index) => edit({ context: context.filter((_, n) => n !== index) }) : undefined
        }
      />
      {editable && (
        <AddContext pending={pending} add={(item) => edit({ context: [...context, item] })} />
      )}
    </>
  )
}

function CardNotices({ dialog, editor }: EditorProps) {
  const { card, error } = dialog
  return (
    <>
      {editor.externallyChanged && (
        <div className="bb-unsaved-bar" role="status">
          <span>This card changed in the background.</span>
          <BoardButton className="bb-push" icon={RotateCcw} onClick={editor.loadLatest}>
            Load latest
          </BoardButton>
        </div>
      )}
      {error && (
        <p className="bb-error" role="alert">
          {error}
        </p>
      )}
      {card?.state === "failed" && card.error && (
        <p className="bb-error" role="alert">
          {card.error}
        </p>
      )}
    </>
  )
}

/** The actions of a card that can no longer be edited: its task's, or restoring an archived idea. */
function SettledActions({ dialog, editor }: EditorProps) {
  const { card, busy, go } = dialog
  const { submit, where } = editor
  if (!card) return null
  return (
    <CardActions
      key={card.task ?? card.id}
      card={card}
      busy={busy}
      submit={submit}
      go={go}
      retry={card.state === "failed" ? () => void submit("retry") : undefined}
      machineName={where.running?.name ?? card.remote?.machine}
      // Not offline while the targets load; once read, a machine they lack is removed.
      machineOffline={!!card.remote && where.loaded && !where.running?.connected}
    />
  )
}

function EditingActions({ dialog, editor }: EditorProps) {
  const { card, board, busy, go } = dialog
  const { draft, hasEdits, timing, where, leave } = editor
  const scheduled = card?.state === "scheduled"
  const signedOut = !draft.machine && agentGap(board, draft.agent) === "signed-out"
  return (
    <EditFooter
      card={card}
      busy={busy}
      canSave={editor.canSave}
      timing={timing}
      startBlocked={remoteStartBlocked(draft, where.selected)}
      hint={editHint({
        isNew: !card,
        scheduled,
        failed: card?.state === "failed",
        hasEdits,
        agent: draft.agent,
        signedOut,
        timing,
      })}
      signIn={
        card && !scheduled && signedOut
          ? {
              label: `Sign in to ${agentName(draft.agent)}`,
              open: () => leave(() => go({ view: "setup" })),
            }
          : undefined
      }
      submit={editor.submit}
    />
  )
}

function CardEditor({
  dialog,
  editor,
  ask,
  shell,
}: EditorProps & { ask: () => void; shell: RefObject<HTMLDialogElement | null> }) {
  const { card, project, projectName, busy, canReorder = true } = dialog
  // The project's tile, as on the Board's cards and in the sidebar.
  const facts = projectFacts({ id: project, name: projectName || project }, useProjectLooks())
  const { discard, keepEditing } = editor
  const StateIcon = card ? CARD_ICONS[card.state] : Lightbulb
  return (
    <div className="bb-edit">
      <div className="bb-dialog-header bb-row">
        <h2 id="board-card-heading">
          <StateIcon size={16} />
          <strong>{cardHeading(card)}</strong>
          {card && ` · ${card.id}`}
        </h2>
        <div className="bb-push bb-row">
          {card && <AskAgentButton onClick={ask} />}
          {card && editor.editable && (
            <CardMenu
              busy={busy}
              dialog={shell}
              order={canReorder && card.state !== "failed" ? editor.order : undefined}
              archive={() => void editor.submit("archive")}
            />
          )}
          <BoardButton
            label="Close card"
            icon={X}
            quiet
            disabled={busy}
            onClick={() => editor.leave()}
          />
        </div>
      </div>
      <div className="bb-fields">
        {projectName && (
          <span className="bb-project">
            <ProjectTile letters={facts.letters} color={facts.color} size="row" />
            {projectName}
            {card?.addedBy && (
              <>
                {" · "}
                <AgentMark agent={card.addedBy} />
                {addedWords(card.addedBy, card.addedFrom)}
              </>
            )}
          </span>
        )}
        <CardTitle editor={editor} />
        <CardRun dialog={dialog} editor={editor} />
        <CardParts dialog={dialog} editor={editor} />
        <CardEvidence dialog={dialog} editor={editor} />
        <CardNotices dialog={dialog} editor={editor} />
      </div>
      {discard && (
        <DiscardBar
          keep={keepEditing}
          discard={() => {
            keepEditing()
            discard()
          }}
        />
      )}
      {editor.editable ? (
        <EditingActions dialog={dialog} editor={editor} />
      ) : (
        <SettledActions dialog={dialog} editor={editor} />
      )}
    </div>
  )
}

export function CardDialog(props: CardDialogProps) {
  const { card, project, projectName } = props
  const ref = useRef<HTMLDialogElement>(null)
  // Ask agent replaces the card in this dialog, so only one dialog is ever open; Close returns.
  const [asking, setAsking] = useState(false)
  const editor = useCardEditor(props, ref)
  const { editable, canSave, save } = editor
  const saves = !asking && editable && canSave
  // Leaving the Ask agent view returns to the card; leaving the card closes the dialog.
  const leave = asking ? () => setAsking(false) : () => editor.leave()
  const shell = asking
    ? { className: "board-ask", "aria-label": "Ask agent" }
    : { className: "bb-dialog", "aria-labelledby": "board-card-heading" }

  return (
    <dialog
      {...shell}
      ref={ref}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) leave()
      }}
      onKeyDown={(event) => {
        if (!saves || event.key !== "Enter" || event.nativeEvent.isComposing) return
        if (!event.metaKey && !event.ctrlKey) return
        event.preventDefault()
        save()
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        leave()
      }}
    >
      {asking && card ? (
        <AgentRequest
          project={project}
          name={projectName}
          scope={`Board · ${card.id}`}
          close={() => setAsking(false)}
        />
      ) : (
        <CardEditor dialog={props} editor={editor} ask={() => setAsking(true)} shell={ref} />
      )}
    </dialog>
  )
}
