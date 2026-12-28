// A file's actions as buttons, in the Files tab.

import { fullPathOf } from "../DocPathChip.tsx"
import { type FileActionsOf, fileActions } from "./file-actions.tsx"
import { Hint } from "./Hint.tsx"

export function FileActions({
  compact = false,
  ...of
}: FileActionsOf & {
  /** One-row Files actions; labels appear when the pane has room. */
  compact?: boolean
}) {
  const full = fullPathOf(of.detail, of.file.name)
  return (
    <div className={compact ? "rs-acts ir-doc-actions" : "rs-acts"}>
      {fileActions(of).map(({ label, icon, run, disabled }, i) => (
        <Hint key={label} label={label === "Copy path" ? full : label}>
          <button
            type="button"
            className={i === 0 ? "rs-act p1" : "rs-act"}
            aria-label={label}
            disabled={disabled}
            onClick={run}
          >
            {icon}
            <span>{label}</span>
          </button>
        </Hint>
      ))}
    </div>
  )
}
