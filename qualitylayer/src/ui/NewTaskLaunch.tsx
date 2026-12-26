// New task's rows under the request, in the order a person decides them: the project, where the agent
// runs, then how it works (factory, agent, branch, extra planners, permissions). One label column for
// all of them; what few people change shows its value and opens on demand.

import {
  AppWindowIcon,
  BotIcon,
  FolderIcon,
  GitBranchIcon,
  NetworkIcon,
  ScanEyeIcon,
  SettingsIcon,
} from "lucide-react"
import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import { routeHash } from "./hooks-route-hash.ts"
import { leaving } from "./kit/leaving.ts"
import {
  FactoryRow,
  type NewTaskModel,
  ReviewFactoryRow,
  type RowProps,
} from "./NewTaskFactoryRows.tsx"
import { LaunchRow, ResumeList } from "./NewTaskParts.tsx"
import { ReviewCheckout } from "./NewTaskReview.tsx"
import { WHERE } from "./new-task-copy.tsx"
import { useSignedOutAgents } from "./new-task-sign-ins.ts"
import { ProjectPicker } from "./ProjectPicker.tsx"
import { AgentLaunchFields } from "./run/AgentLaunchFields.tsx"
import { BranchPick } from "./run/BranchPick.tsx"
import { ExtraPlanners } from "./run/ExtraPlanners.tsx"
import { TerminalHandoff } from "./run/LaunchPrompt.tsx"
import { ChangePermissions, permissionFacts } from "./run/PermissionsOff.tsx"
import { Segmented } from "./Segmented.tsx"
import { Hint } from "./sidebar/Hint.tsx"

const isTask = (m: NewTaskModel) => m.kind === "feature" || m.kind === "bugfix"

function chosenPath(m: NewTaskModel): string | null {
  return m.target && m.target.available !== false ? m.target.path : null
}

function ProjectRow({ props, m }: RowProps) {
  return (
    <LaunchRow icon={FolderIcon} label="Project">
      <ProjectPicker
        heading={false}
        projects={props.projects}
        value={m.target}
        onChange={m.chooseTarget}
        api={props.folderApi}
        canChoose={m.canConfigure}
        disabled={m.starting}
        onBusy={m.setChoosingFolder}
        knownOnly={!m.inApp}
      />
    </LaunchRow>
  )
}

function WhereRow({ m }: { m: NewTaskModel }) {
  return (
    <LaunchRow icon={AppWindowIcon} label="Runs">
      <Segmented
        size="md"
        label="New task: where the agent runs"
        value={m.where}
        options={WHERE.map((option) => ({
          ...option,
          disabled: m.starting || m.copying || (option.id === "app" && m.appOff !== null),
        }))}
        onChange={m.setChosenWhere}
      />
      {m.appOff !== null ? (
        <p className="q-nt-hint" role="status">
          {m.appOff}
        </p>
      ) : null}
    </LaunchRow>
  )
}

const AGENT_ROLE = {
  feature: { label: "Planner", icon: NetworkIcon },
  bugfix: { label: "Planner", icon: NetworkIcon },
  chat: { label: "Agent", icon: BotIcon },
  review: { label: "Reviewer", icon: ScanEyeIcon },
} as const

function AgentRow({ props, m }: RowProps) {
  const signedOut = useSignedOutAgents(props.agentHealth)
  const native = isNativeAgent(m.agent) ? m.agent : null
  return (
    <LaunchRow {...AGENT_ROLE[m.kind]}>
      <div className="q-nt-pair">
        <AgentLaunchFields
          scope="New task"
          modelRole={isTask(m) ? "Planner" : undefined}
          defaultModel={m.own ? props.config.planning.defaults[m.own].model : undefined}
          installed={props.installed}
          supported={m.supported}
          disabled={m.starting}
          canConfigure={!m.supported || m.canConfigure}
          location={false}
          nativeOnly
          value={{
            agent: m.agent,
            model: m.values.model,
            effort: m.values.effort,
            runWhere: "app",
          }}
          onChange={m.changeAgent}
          signedOut={signedOut}
        />
        <Hint label="Model settings">
          <a
            className="q-btn icon"
            aria-label="Model settings"
            href={routeHash({
              view: "settings",
              tab: "models",
              ...(native ? { modelAgent: native } : {}),
            })}
            onClick={leaving(props.onClose)}
          >
            <SettingsIcon size={14} aria-hidden="true" />
          </a>
        </Hint>
      </div>
      {native && signedOut?.includes(native) ? (
        <p className="q-nt-hint" data-testid="new-task-signed-out">
          <span>
            {AGENT_NAMES[native]} isn’t signed in. Choose another agent, or{" "}
            <a
              className="q-link"
              href={routeHash({ view: "setup" })}
              onClick={leaving(props.onClose)}
            >
              sign in from Setup
            </a>
            .
          </span>
        </p>
      ) : null}
    </LaunchRow>
  )
}

function BranchRow({ m }: { m: NewTaskModel }) {
  // A review reads a change that already exists, so it picks no branch.
  // A factory reads a pull request where it is; only QualityLayer's own review checks it out.
  if (m.kind === "review") return m.factoryId ? null : <ReviewCheckout text={m.prompt} />
  return (
    <LaunchRow icon={GitBranchIcon} label="Branch">
      <BranchPick
        scope="New task"
        state={m.branchState}
        resolved={m.resolved}
        current={m.shownBranch}
        disabled={m.starting || !m.canConfigure}
        onChange={(patch) => {
          m.setBranchState((current) => ({ ...current, ...patch }))
          m.setProblem(null)
        }}
      />
    </LaunchRow>
  )
}

function PermissionRow({ props, m }: RowProps) {
  const { off, words, icon } = permissionFacts(m.agent, m.permission)
  return (
    <LaunchRow
      icon={icon}
      label="Permissions"
      testId={off ? "permissions-off" : "permissions-line"}
    >
      <p className="q-nt-value">
        {words}
        <ChangePermissions onLeave={props.onClose} />
      </p>
    </LaunchRow>
  )
}

function ChatResume({ m }: { m: NewTaskModel }) {
  if (m.kind !== "chat" || !m.inApp || m.target === null || m.target.available === false)
    return null
  return (
    <ResumeList
      label={m.target.project.name}
      path={m.target.path}
      list={m.sessions}
      busy={m.resuming}
      disabled={!m.canStart || m.starting}
      onResume={(session) => void m.resume(session)}
    />
  )
}

function TerminalSection({ props, m }: RowProps) {
  if (m.inApp || m.empty) return null
  return (
    <TerminalHandoff
      prompt={m.done && m.copied ? m.copied.text : m.previewText}
      files={m.files.length}
      empty={m.empty}
      testId="new-task-command"
      copyTestId="new-task-copy"
      disabled={m.copyBlocked}
      onCopy={() => void m.copy()}
      copied={m.done}
      copying={m.copying}
      folder={chosenPath(m)}
      folderLabel="project folder"
      onCopyFolder={async (path) =>
        (await props.onCopy(path, "Copied the project folder")) !== false
      }
    />
  )
}

export function NewTaskLaunchSection({ props, m }: RowProps) {
  const planners = m.plannable ? (
    <ExtraPlanners
      main={m.inApp ? m.agent : "other"}
      installed={props.installed}
      value={m.planners}
      onChange={m.setPlanners}
      disabled={m.inApp ? m.starting || !m.canConfigure : m.copying}
    />
  ) : null
  return (
    <>
      <div className="q-nt-rows">
        <ProjectRow props={props} m={m} />
        <WhereRow m={m} />
        {m.inApp ? (
          <>
            {isTask(m) ? <FactoryRow props={props} m={m} /> : null}
            {m.kind === "review" ? <ReviewFactoryRow m={m} /> : null}
            <AgentRow props={props} m={m} />
            <BranchRow m={m} />
          </>
        ) : null}
        {planners}
        {m.inApp ? <PermissionRow props={props} m={m} /> : null}
      </div>
      <ChatResume m={m} />
      <TerminalSection props={props} m={m} />
    </>
  )
}
