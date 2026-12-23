// Settings › Models: who gives the second opinion on this agent's Plans and changes, as the App picks an
// agent anywhere: agent, model, effort. Automatic is the first agent here from another model family.
// Standard decides when one runs (Factories › Standard › Second opinion).

import { CircleDashedIcon, UserCheckIcon } from "lucide-react"
import { AGENT_DISPLAY_ORDER, AGENT_NAMES, type NativeAgent } from "../../core/agents/ids.ts"
import type { Config, EffortChoice } from "../../core/config-values.ts"
import { AgentMark } from "../kit/marks/index.ts"
import { ModelPick, type PickOption } from "../ModelPick.tsx"
import { agentEfforts, agentModelChoices, ModelEffortPicks } from "../run/AgentLaunchFields.tsx"
import { OWN_PICK } from "./Defaults.tsx"
import { SettingRow } from "./Rows.tsx"
import { automaticReviewer, secondOpinionOf } from "./second-opinion.ts"

const SCOPE = "Second opinion"
/** What a review reads at unless its reviewer names a level (cross-command.ts REVIEW_EFFORT). */
const REVIEW_EFFORT: EffortChoice = "high"

const agentOption = (id: NativeAgent, note?: string): PickOption => ({
  id,
  name: AGENT_NAMES[id],
  icon: <AgentMark agent={id} size={14} />,
  ...(note ? { note } : {}),
})

type Choice = { agent?: string; model?: string; effort?: EffortChoice }

export function SecondOpinionRow({
  agent,
  config,
  here,
  disabled,
  error,
  onSave,
}: {
  /** Whose work is read. */
  agent: NativeAgent
  config: Config
  /** The agents on this computer. */
  here: readonly NativeAgent[]
  disabled: boolean
  error: string | undefined
  onSave: (patch: unknown) => void
}) {
  const held = config.secondOpinion.reviewers[agent]
  const auto = automaticReviewer(config, agent, here)
  const now = secondOpinionOf(config, agent, here)
  const named = held.agent === "auto" ? null : held.agent
  const missing = named !== null && !here.includes(named)
  const save = (choice: Choice) =>
    onSave({ secondOpinion: { reviewers: { [agent]: { ...held, ...choice } } } })
  const offered = AGENT_DISPLAY_ORDER.filter(
    (id) => id !== agent && (here.includes(id) || id === named),
  )
  const hint =
    named === null || missing
      ? now
        ? `Now ${AGENT_NAMES[now.agent]} · ${now.label}`
        : "Needs a second agent on this computer."
      : "Used when Standard asks for a second opinion."
  return (
    <SettingRow
      testId="second-opinion-row"
      icon={<UserCheckIcon className="size-[15px]" />}
      label={`Who reviews ${AGENT_NAMES[agent]}’s work`}
      hint={hint}
      below={
        error ? (
          <p className="q-mdl-problem" role="alert">
            {error} The reviewer in use stays.
          </p>
        ) : null
      }
    >
      <fieldset className="q-second-picks" aria-label={SCOPE}>
        <ModelPick
          label={`${SCOPE}: agent`}
          look="row"
          value={named ?? "auto"}
          disabled={disabled || (offered.length === 0 && named === null)}
          options={[
            {
              id: "auto",
              name: "Automatic",
              ...(auto
                ? { note: AGENT_NAMES[auto], icon: <AgentMark agent={auto} size={14} /> }
                : { icon: <CircleDashedIcon size={14} /> }),
            },
            ...offered.map((id) => agentOption(id, here.includes(id) ? undefined : "Not here")),
          ]}
          // The next agent starts on its own second-opinion model, at the review's effort.
          onChange={(next) => save({ agent: next, model: "", effort: "" })}
        />
        {named !== null && !missing ? (
          <ModelEffortPicks
            agent={named}
            scope={SCOPE}
            modelRole={undefined}
            model={held.model || config.secondOpinion.models[named]}
            effort={held.effort ?? REVIEW_EFFORT}
            choices={agentModelChoices(
              named,
              held.model || config.secondOpinion.models[named],
              config.secondOpinion.models[named],
            ).filter((option) => option.id !== OWN_PICK)}
            efforts={agentEfforts(named).filter((option) => option.id !== OWN_PICK)}
            custom={undefined}
            disabled={disabled}
            onChange={save}
          />
        ) : null}
      </fieldset>
    </SettingRow>
  )
}
