// The project's own checks as they ran: each command with its result, the commit they ran on, and the one
// checked out now. Where they differ, that is said first.

import type { VerifyActivity, VerifyCheck, VerifyRevision } from "../../../core/verify-activity.ts"

const OUTCOME: Record<VerifyCheck["outcome"], string> = {
  passed: "Passed",
  failed: "Failed",
  "not-run": "Not run",
  "timed-out": "Timed out",
  interrupted: "Interrupted",
}

type Receipt = NonNullable<VerifyActivity["projectChecks"]>

const sameCommit = (a: VerifyRevision, b: VerifyRevision): boolean =>
  a.head.startsWith(b.head) || b.head.startsWith(a.head)

/** The checks ran on something else than what is checked out now. */
function ranElsewhere({ checked, checkout }: Receipt): boolean {
  if (!checked) return false
  const [ranOn, now] = [checked.branch, checkout?.branch]
  if (ranOn !== undefined && now !== undefined && ranOn !== now) return true
  return checkout !== undefined && !sameCommit(checked, checkout)
}

function Revisions({ checked, checkout }: Receipt) {
  const rows = Object.entries({
    Checked: checked,
    "Checked out now": checkout,
  })
  return (
    <dl>
      {rows.map(([name, revision]) =>
        revision ? (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <code title={revision.head}>{revision.head.slice(0, 7)}</code>
              {revision.branch ? <code>{revision.branch}</code> : null}
            </dd>
          </div>
        ) : null,
      )}
    </dl>
  )
}

export function CheckReceipt({ receipt }: { receipt: Receipt }) {
  return (
    <div className="sl-receipt" data-testid="check-receipt">
      {ranElsewhere(receipt) ? (
        <p className="sl-elsewhere">These checks ran on another version of the code.</p>
      ) : null}
      <ul>
        {receipt.commands.map(({ command, outcome, exit, why }) => (
          <li key={command} data-outcome={outcome}>
            <code>{command}</code>
            <small>
              {OUTCOME[outcome]}
              {outcome === "failed" && exit !== null ? ` (exit ${exit})` : ""}
            </small>
            {why ? <p>{why}</p> : null}
          </li>
        ))}
      </ul>
      <Revisions {...receipt} />
    </div>
  )
}
