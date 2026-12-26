import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { ICON_NAMES } from "../icon-names.ts"
import { isRecord } from "../plain-record.ts"
import { unknownIcon } from "../unknown-icon.ts"

/** Every `icon:` of factory.yaml that the App has no drawing for: it shows a plain mark instead. */
export function checkIcons(value: unknown, path: string, out: FactoryDiagnostic[]): void {
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries()) checkIcons(item, `${path}/${at}`, out)
    return
  }
  if (!isRecord(value)) return
  for (const [key, item] of Object.entries(value)) {
    const at = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
    if (key !== "icon" || typeof item !== "string") checkIcons(item, at, out)
    else if (!ICON_NAMES.some((name) => name === item))
      out.push({
        severity: "warning",
        code: "ql.icon",
        file: `factory.yaml#${at}`,
        message: unknownIcon(item),
      })
  }
}
