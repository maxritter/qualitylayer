// The table of the eight agents in Settings › Agents: its version and account, where its
// integration stands, the switch that lets QualityLayer use it, and the ⋯ menu with Edit launch and Repair.

import { BoxIcon, EllipsisIcon, SquarePenIcon, WrenchIcon } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import type { AgentHealth } from "../../core/agents/health-types.ts"
import { AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import type { IntegrationHealth } from "../../core/install/integration.ts"
import { InstallAction } from "../kit/InstallAction.tsx"
import { AgentMark } from "../kit/marks/index.ts"

import { integrationState, versionOf } from "./agent-facts.tsx"
import type { Reading } from "./useIntegration.ts"
import "./agent-table.css"

export type AgentRowData = {
  agent: NativeAgent
  health: AgentHealth | undefined
  integration: IntegrationHealth | undefined
  enabled: boolean
}

export type AgentActions = {
  onUse: (agent: NativeAgent, enabled: boolean) => unknown
  onRepair: (agent: NativeAgent) => void
  onEdit: (agent: NativeAgent) => void
  /** Open the list of models of an agent that takes ids of its own. */
  onModels: (agent: NativeAgent) => void
  /** Read QualityLayer's part of the agents again, after a read that failed. */
  onRetry: () => void
  /** Copy the command that installs an agent with no install page. */
  onCopy: (text: string) => unknown
}

type RowProps = AgentActions & {
  row: AgentRowData
  /** The person may change what starts a program here; without it Repair stays as it is. */
  permitted: boolean
  repairing: boolean
  reading: Reading
}

function IntegrationCell({ row, onRepair, onRetry, permitted, repairing, reading }: RowProps) {
  const state = integrationState(row.health, row.integration, reading)
  const name = AGENT_NAMES[row.agent]
  return (
    <td
      className="q-ag-intc"
      data-testid={`agent-integration-${row.agent}`}
      title={state.detail ?? (state.kind === "ok" ? state.text : undefined)}
    >
      <span className="q-ag-int" data-kind={state.kind}>
        {state.icon}
        {/* A ready agent is the check alone (its tooltip and a screen reader say Installed); words are for exceptions. */}
        <span className={state.kind === "ok" ? "sr-only" : "q-ag-int-text"}>{state.text}</span>
        {state.retry ? (
          <button type="button" className="q-link" onClick={onRetry}>
            Try again
          </button>
        ) : null}
        {state.repairable ? (
          <button
            type="button"
            className="q-link"
            disabled={!permitted || repairing}
            onClick={() => onRepair(row.agent)}
            aria-label={`Repair ${name}`}
          >
            {repairing ? "Repairing…" : "Repair"}
          </button>
        ) : null}
      </span>
    </td>
  )
}

function UseCell({ row, onUse, onCopy }: RowProps) {
  const name = AGENT_NAMES[row.agent]
  if (row.health?.status === "not-found")
    return (
      <td className="q-ag-use">
        <InstallAction agent={row.agent} onCopy={onCopy} />
      </td>
    )
  return (
    <td className="q-ag-use">
      <Switch
        checked={row.enabled}
        aria-label={`Use ${name}`}
        onCheckedChange={(on) => onUse(row.agent, on)}
      />
    </td>
  )
}

/** Keep model selection visible alongside launch and repair settings. */
function MoreMenu({ row, onEdit, onModels, onRepair, permitted, repairing }: RowProps) {
  const name = AGENT_NAMES[row.agent]
  return (
    <td className="q-ag-more">
      <span className="q-ag-more-set">
        <button
          type="button"
          className="q-ag-more-btn q-ag-models"
          aria-label={`Models for ${name}`}
          data-testid={`agent-models-${row.agent}`}
          onClick={() => onModels(row.agent)}
        >
          <BoxIcon aria-hidden="true" className="size-[14px]" /> Models
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="q-ag-more-btn"
                aria-label={`More for ${name}`}
                data-testid={`agent-more-${row.agent}`}
              />
            }
          >
            <EllipsisIcon aria-hidden="true" className="size-[14px]" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={10} className="min-w-[210px]">
            <DropdownMenuItem onClick={() => onEdit(row.agent)}>
              <SquarePenIcon aria-hidden="true" />
              Edit launch…
            </DropdownMenuItem>

            {row.health?.status === "not-found" ? null : (
              <DropdownMenuItem
                disabled={!permitted || repairing}
                onClick={() => onRepair(row.agent)}
              >
                <WrenchIcon aria-hidden="true" />
                Repair skill and hooks
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </td>
  )
}

function AgentRow(props: RowProps) {
  const { row } = props
  const missing = row.health?.status === "not-found"
  const version = missing ? null : versionOf(row.health?.version ?? null)
  const account = missing ? null : (row.health?.account ?? null)
  return (
    <tr data-agent={row.agent}>
      <th scope="row" className="q-ag-name">
        <span className="q-ag-who">
          <AgentMark agent={row.agent} size={15} />
          <b>{AGENT_NAMES[row.agent]}</b>
        </span>
      </th>
      <td
        className="q-ag-ver"
        title={
          version === null
            ? undefined
            : row.health?.path
              ? `${version} · found at ${row.health.path}`
              : version
        }
      >
        {version ?? "—"}
      </td>
      <td
        className="q-ag-acc"
        data-known={
          row.health?.accountCheck && row.health.accountCheck.state !== "unknown" ? true : undefined
        }
        title={row.health?.accountTitle ?? undefined}
      >
        {missing ? "—" : (account ?? "Not checked")}
      </td>
      <IntegrationCell {...props} />
      <UseCell {...props} />
      <MoreMenu {...props} />
    </tr>
  )
}

export function AgentTable({
  rows,
  permitted,
  repairing,
  reading,
  ...actions
}: AgentActions & {
  rows: AgentRowData[]
  permitted: boolean
  repairing: NativeAgent | null
  reading: Reading
}) {
  return (
    <table className="q-ag-table" aria-label="Agents on this computer">
      <colgroup>
        <col className="q-ag-c-who" />
        <col className="q-ag-c-ver" />
        <col />
        <col className="q-ag-c-int" />
        <col className="q-ag-c-use" />
        <col className="q-ag-c-more" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">Agent</th>
          <th scope="col">Version</th>
          <th scope="col">Account</th>
          <th scope="col">Integration</th>
          <th scope="col">Use</th>
          <th scope="col">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <AgentRow
            key={row.agent}
            row={row}
            permitted={permitted}
            repairing={repairing === row.agent}
            reading={reading}
            {...actions}
          />
        ))}
      </tbody>
    </table>
  )
}
