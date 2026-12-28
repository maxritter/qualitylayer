import { type ReactNode, useId } from "react"
import type { AgentView } from "../../core/config-values.ts"
import type { RunWindow, WorkflowController } from "../run-context.tsx"
import { AgentSurface } from "./AgentSurface.tsx"
import type { ContextDraftTarget } from "./conversation/context-draft.ts"
import { DockControlsMenu, DockHeaderPortals, SessionInfoDialog } from "./DockControlsMenu.tsx"
import { DockConversationBridge } from "./DockConversationBridge.tsx"
import { DockTerminalPane } from "./DockTerminalPane.tsx"
import { DockWindowNotices } from "./DockWindowNotices.tsx"
import { placementStyle } from "./dock-helpers.ts"
import type { TaskAgentControls } from "./task-controls.ts"
import { useDockWindowController } from "./use-dock-window.ts"

export type DockWindowProps = {
  contextTarget?: ContextDraftTarget
  run: RunWindow
  phone: boolean
  visible: boolean
  onWorkflowController?(value: WorkflowController | undefined): void
  onTaskControls?(value: TaskAgentControls | undefined): void
  keepSessionControls?: boolean
  readOnly?: boolean
  allowReadOnlyStop?: boolean
  /** A history window's way back, named for what the tab shows then ("Back to the build"). */
  historyBack?: string
  history?: RunWindow[]
  onHistory?: (id?: string) => void
  agentView?: AgentView
  inheritedView?: AgentView
  onOpenTaskFile?(task: string, name: string): void
  /** Drawn above the window's body: a plain terminal's bar. */
  header?: ReactNode
  /** The tab's other ways to work, in this window's session menu. */
  menu?: ReactNode
}

export function DockWindow({
  contextTarget,
  run,
  phone,
  visible,
  onWorkflowController,
  onTaskControls,
  keepSessionControls = false,
  readOnly = false,
  allowReadOnlyStop = false,
  historyBack,
  history = [],
  onHistory,
  agentView = "terminal",
  inheritedView,
  onOpenTaskFile,
  header,
  menu,
}: DockWindowProps) {
  const windowId = useId()
  const w = useDockWindowController({
    contextTarget,
    run,
    phone,
    visible,
    onWorkflowController,
    onTaskControls,
    keepSessionControls,
    readOnly,
    allowReadOnlyStop,
    onHistory,
    agentView,
    inheritedView,
  })
  const labelledBy = w.shared
    ? w.conversationShown
      ? w.layout?.sidebarTabId?.replace(/(?:terminal|agent)$/, "conversation")
      : w.layout?.sidebarTabId
    : undefined
  const controls = (
    <DockControlsMenu
      run={run}
      label={w.label}
      status={w.term.status}
      statusSummary={w.statusSummary}
      modelAndEffort={w.modelAndEffort}
      permissions={w.permissions}
      readOnly={readOnly}
      allowReadOnlyStop={allowReadOnlyStop}
      headerOwnsSessionControls={w.headerOwnsSessionControls}
      active={w.active}
      watching={w.watching}
      plainShell={w.plainShell}
      configurable={w.configurable}
      canInterrupt={w.canInterrupt}
      canStop={w.taskControls.canStop}
      busy={w.busy}
      menu={menu}
      history={history}
      settingsButton={w.settingsButton}
      onAct={(action) => void w.act(action)}
      onOpenSessionSheet={w.openSessionSheet}
      onToggleAppearance={() => w.toggleSettings("appearance")}
      onOpenInformation={() => w.setInformationOpen(true)}
      onViewHistory={w.viewHistory}
    />
  )
  return (
    <>
      <DockHeaderPortals
        visible={visible}
        layout={w.layout}
        plainShell={w.plainShell}
        conversationShown={w.conversationShown}
        conversationAvailable={w.conversationAvailable}
        chooseView={w.chooseView}
        controls={controls}
      />
      <AgentSurface active={w.shown}>
        <section
          className={`q-run-dock${w.term.attention === "waiting" && w.active ? " waiting" : ""}`}
          data-view={w.conversationShown ? "conversation" : "terminal"}
          aria-label={`${w.label}'s window`}
          data-testid="agent-window"
          data-task-agent="true"
          data-position="right"
          data-folded="false"
          data-agent-history={readOnly ? "true" : undefined}
          data-terminal-dock=""
          data-run-active={visible}
          data-narrow={w.narrow ? "true" : undefined}
          hidden={!visible || !w.shared || w.layout?.panel !== "terminal"}
          style={placementStyle(w.layout?.sidebarSheetHost, w.layout?.sidebarRect)}
          id={w.shared && visible ? "terminal-right-panel" : undefined}
          role={w.shared ? "tabpanel" : undefined}
          aria-labelledby={labelledBy}
        >
          <div id={windowId} className="q-run-body">
            {header}
            <DockWindowNotices
              run={run}
              label={w.label}
              active={w.active}
              readOnly={readOnly}
              allowReadOnlyStop={allowReadOnlyStop}
              blocked={w.blocked}
              conversationShown={w.conversationShown}
              historyBack={historyBack}
              section={w.section}
              renderer={w.term.renderer}
              reconnectState={w.term.reconnectState}
              truncated={w.term.truncated}
              error={w.error}
              actionError={w.actionError}
              onShowTerminal={w.showTerminal}
              onViewHistory={() => w.viewHistory()}
              onCloseSettings={w.closeSettings}
              onRetryRenderer={() => w.term.terminal.current?.retryRenderer?.()}
              onOpenSessionSheet={w.openSessionSheet}
              onClearAndRefresh={() => {
                w.setError(undefined)
                void w.refresh()
              }}
              onClearAndReconnect={() => {
                w.setError(undefined)
                w.reconnect((value) => value + 1)
              }}
            />
            <DockConversationBridge
              run={run}
              currentRun={w.currentRun}
              adapter={w.adapter}
              terminal={w.term.terminal}
              label={w.label}
              shown={w.shown}
              conversationShown={w.conversationShown}
              pendingArtifactLaunch={w.pendingArtifactLaunch}
              unsupportedContext={w.unsupportedContext}
              contextTarget={contextTarget}
              active={w.active}
              firstTurnStarted={w.firstTurnStarted}
              attention={w.term.attention}
              readOnly={readOnly}
              viewer={w.term.viewer}
              transportStatus={
                w.term.reconnectState?.status ?? (w.error ? "disconnected" : undefined)
              }
              busy={w.busy}
              canInterrupt={w.canInterrupt}
              headerOwnsSessionControls={w.headerOwnsSessionControls}
              canContinue={w.canContinue}
              configurable={w.configurable}
              sheetRequested={w.sheetRequested}
              interruptRequested={w.taskControls.interruptRequested}
              hasTaskControls={Boolean(onTaskControls)}
              output={w.term.output}
              more={w.more}
              messageDraft={w.drafts.messageDraft}
              keptDrafts={w.drafts.keptDrafts}
              draftLimit={w.drafts.draftLimit}
              messageQueue={w.drafts.messageQueue}
              entryRef={w.drafts.entryRef}
              readConversation={w.readConversation}
              observeTurnEnd={w.taskControls.observeTurnEnd}
              type={w.term.type}
              remember={w.drafts.remember}
              commitEntry={w.drafts.commitEntry}
              changeMessageDraft={w.drafts.changeMessageDraft}
              changeMessageQueue={w.drafts.changeMessageQueue}
              changeQuestionDraft={w.drafts.changeQuestionDraft}
              useKeptDraft={w.drafts.useKeptDraft}
              refresh={w.refresh}
              select={w.select}
              onSettingsOpened={() => w.requestSheet(false)}
              onApplySettings={async (settings, confirmBypass) =>
                (await w.act(
                  "configure",
                  { settings, ...(confirmBypass ? { confirmBypass: true } : {}) },
                  true,
                )) === true
              }
              onInterrupt={async () => (await w.act("interrupt")) === true}
              onTakeControl={() => void w.act("take-control")}
              onResume={() => w.act("resume", { mode: "continue" })}
              onShowTerminal={w.showTerminal}
              onOpenTaskFile={onOpenTaskFile}
            />
            <DockTerminalPane
              run={run}
              label={w.label}
              root={w.root}
              conversationShown={w.conversationShown}
              presentation={w.term.presentation}
              error={w.error}
              terminalReceipt={w.term.terminalReceipt}
              active={w.active}
              readOnly={readOnly}
              watching={w.watching}
              phone={phone}
              attention={w.term.attention}
              firstTurnStarted={w.firstTurnStarted}
              state={w.state}
              viewer={w.term.viewer}
              busy={w.busy}
              canContinue={w.canContinue}
              hasHandoff={Boolean(w.adapter.handoffWorkflow)}
              onFocusTerminal={() => w.term.terminal.current?.focus()}
              onTakeControl={() => void w.act("take-control")}
              onRetryHandoff={w.retryHandoff}
              onShowTerminal={w.showTerminal}
              onSendRequest={async () => {
                await w.act("send-request")
              }}
              onResume={(mode) => void w.act("resume", { mode })}
              onStartFresh={w.startFreshRun}
            />
          </div>
        </section>
      </AgentSurface>
      <SessionInfoDialog
        open={w.informationOpen && visible}
        onOpenChange={w.setInformationOpen}
        run={run}
        label={w.label}
        modelAndEffort={w.modelAndEffort}
        permissions={w.permissions}
        settingsButton={w.settingsButton}
      />
    </>
  )
}
