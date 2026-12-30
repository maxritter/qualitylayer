// `x-qualitylayer.environment`: the running product, part by part in the order of the file.
import type { FactoryEnvironmentDef, FactoryEnvironmentPart } from "../../../factory-contracts.ts"
import { parseDurationSeconds } from "../components/manifest.ts"
import { type Fields, given, numberOf, recordOf, stringsOf, textOf } from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"

const START_SECONDS = 60

/** Where to look when the file names no address: the start page behind an http ready check. */
const startPage = (ready: string): string => /^https?:\/\/[^/]+/.exec(ready)?.[0] ?? ready

function partOf(id: string, raw: Fields): FactoryEnvironmentPart {
  const ready = textOf(raw.ready) ?? ""
  return {
    id,
    ...given({ run: textOf(raw.run), port: numberOf(raw.port) }),
    folder: textOf(raw.folder) ?? ".",
    ready,
    timeoutSeconds: parseDurationSeconds(raw.timeout, START_SECONDS),
    open: textOf(raw.open) ?? startPage(ready),
    shared: raw.shared === true,
    reloads: raw.reloads === true,
  }
}

export function buildEnvironment(raw: unknown): FactoryEnvironmentDef | undefined {
  const environment = recordOf(raw)
  if (!environment) return undefined
  const signIn = recordOf(environment.signIn)
  return {
    copy: stringsOf(environment.copy) ?? [],
    parts: Object.entries(recordOrEmpty(environment.parts)).flatMap(([id, part]) =>
      isRecord(part) ? [partOf(id, part)] : [],
    ),
    ...given({
      signIn: signIn && given({ run: textOf(signIn.run), open: textOf(signIn.open) }),
    }),
  }
}
