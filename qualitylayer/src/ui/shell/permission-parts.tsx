// What the two places that answer a permission say alike: the row's "Answer…" and the conversation's card.

import {
  asksInTerminal,
  changeHidden,
  type PendingApproval,
  rememberedFor,
  rememberedRules,
} from "../../core/conversation/types.ts"
import "./task-bar.css"

/** Under what a call does: the folder it runs in, and that a file change is only named. */
export function AskedNotes({ approval }: { approval: PendingApproval }) {
  return (
    <>
      {approval.cwd ? (
        <span className="tb-permit-note">
          In <code>{approval.cwd}</code>
        </span>
      ) : null}
      {changeHidden(approval) ? (
        <span>
          The change itself is not shown here.
          {asksInTerminal(approval) ? " Read it in the terminal." : ""}
        </span>
      ) : null}
    </>
  )
}

/** The words of the button that lets the agent remember: exactly what it would allow, and for how long. */
export function RememberWords({ approval }: { approval: PendingApproval }) {
  return (
    <span className="tb-permit-rule">
      Allow{" "}
      {rememberedRules(approval)?.map((rule, at) => (
        <span key={rule}>
          {at > 0 ? " and " : ""}
          <code>{rule}</code>
        </span>
      ))}{" "}
      {rememberedFor(approval)}
    </span>
  )
}
