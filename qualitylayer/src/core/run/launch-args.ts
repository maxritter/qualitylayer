import { AGENT_NAMES, type NativeAgent } from "../agents/ids.ts"
import type { AgentCapabilities, PermissionLevel, PermissionMode } from "./launch-permissions.ts"
import type { LaunchSpecInput } from "./launch-spec.ts"

const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NATIVE_ID = /^[A-Za-z0-9_-]{1,128}$/

function checkedSession(agent: NativeAgent, session: string | undefined, uuid: boolean): string {
  if (!session || !(uuid ? UUID : NATIVE_ID).test(session))
    throw new Error(
      `Managed ${AGENT_NAMES[agent]} needs a ${uuid ? "session UUID" : "native session id"}`,
    )
  return session
}

/**
 * The arguments that resume a session, or that start the one QualityLayer chose, and what a managed
 * start adds around them: the agent's own managed arguments, its trust question answered, and the
 * variable that lets commands the agent runs name the session.
 */
export function sessionArguments(
  input: LaunchSpecInput,
  agent: NativeAgent,
  capabilities: AgentCapabilities,
  args: string[],
  env: Record<string, string>,
) {
  if (input.resume) {
    if (!input.session || !NATIVE_ID.test(input.session))
      throw new Error("Invalid native session id")
    args.push(capabilities.resumeArg as string, input.session)
  }
  if (!input.managed) return
  args.push(...capabilities.managedArgs)
  const fresh = capabilities.startSession
  if (fresh && !input.resume) {
    const id = checkedSession(agent, input.session, fresh.id === "uuid")
    args.push(fresh.flag ?? (capabilities.resumeArg as string), id)
  }
  args.push(...capabilities.trustArgs)
  if (capabilities.sessionEnv && input.session) env[capabilities.sessionEnv] = input.session
}

/** OpenCode starts through its plugin, which takes the permission level, model and effort from the environment. */
export function opencodePermission(
  input: LaunchSpecInput,
  perm: PermissionLevel,
  mode: PermissionMode | undefined,
  args: string[],
  env: Record<string, string>,
) {
  if (input.managed && input.purpose.kind !== "terminal") env.QUALITYLAYER_OPENCODE_AGENT = "build"
  if (!input.managed && input.model) {
    if (perm !== "own") env.QUALITYLAYER_OPENCODE_PERMISSION = perm
  } else args.push(...(mode?.args ?? []))
}

export function modelArguments(
  input: LaunchSpecInput,
  agent: NativeAgent,
  capabilities: AgentCapabilities,
  args: string[],
  env: Record<string, string>,
) {
  if (agent === "opencode") {
    if (input.model) {
      env.QUALITYLAYER_OPENCODE_MODEL = input.model
      if (!input.managed && capabilities.modelFlag)
        args.push(capabilities.modelFlag, input.model.replace(/#[^#]*$/, ""))
    }
    if (input.effort) env.QUALITYLAYER_OPENCODE_EFFORT = input.effort
    return
  }
  if (input.model && capabilities.modelFlag) args.push(capabilities.modelFlag, input.model)
  if (input.effort && capabilities.effortArgs)
    args.push(...capabilities.effortArgs.map((arg) => arg.replace("{effort}", input.effort ?? "")))
}

const isPlainAbsolute = (path: string) => ABSOLUTE.test(path) && !/[\0\r\n]/.test(path)

const insideGeneratedInputs = (path: string) =>
  isPlainAbsolute(path) && !path.split(/[\\/]/).some((part) => part === "..")

function attachmentFolder(path: string): string {
  if (!isPlainAbsolute(path)) throw new Error("Invalid launch attachment path")
  return path.replace(/[\\/][^\\/]+$/, "")
}

function taskBriefsFolder({ taskBriefsDir: task, purpose }: LaunchSpecInput): string | undefined {
  if (task === undefined) return undefined
  if (purpose.kind !== "task" || !insideGeneratedInputs(task) || !/[\\/]briefs$/.test(task))
    throw new Error("Invalid bound task briefs directory")
  return task
}

function runBriefsFolder(input: LaunchSpecInput): string | undefined {
  const { purpose, runBriefsDir: run } = input
  if (run === undefined) return undefined
  const validKind = purpose.kind === "new-task" || purpose.kind === "task"
  const validPath =
    insideGeneratedInputs(run) &&
    /[\\/]runs[\\/][A-Za-z0-9][A-Za-z0-9_-]{0,127}[\\/]briefs$/.test(run)
  if (!input.managed || !validKind || !validPath)
    throw new Error("Invalid bound run briefs directory")
  return run
}

function factoryDraftFolder(input: LaunchSpecInput): string | undefined {
  const { purpose, factoryDraftDir: draft } = input
  if (draft === undefined) return undefined
  if (purpose.kind !== "factory" || !insideGeneratedInputs(draft))
    throw new Error("Invalid factory draft directory")
  return draft
}

/** Copilot refuses a command outside its granted folders, so a managed start grants the one of QualityLayer's own. */
function copilotToolsFolder(input: LaunchSpecInput): string | undefined {
  const tools = input.toolsFolder
  if (input.agent !== "copilot" || !input.managed || tools === undefined) return undefined
  if (!isPlainAbsolute(tools)) throw new Error("Invalid tools folder")
  return tools
}

/** The folders a start may grant, each checked whether or not the agent can take it. */
export function grantedFolders(input: LaunchSpecInput): string[] {
  const folders = [
    ...(input.launchFiles ?? []).map((file) => attachmentFolder(file.path)),
    taskBriefsFolder(input),
    runBriefsFolder(input),
    factoryDraftFolder(input),
    copilotToolsFolder(input),
  ]
  return [...new Set(folders.filter((folder) => folder !== undefined))]
}
