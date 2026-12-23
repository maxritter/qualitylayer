import { FACTORIES_REPO_DIR } from "../../factory-contracts.ts"
import type { FactoryPurpose } from "../run/contracts.ts"

/** Where the person's words end and the agent's instructions begin. */
const INSTRUCTIONS = "\n\nThe person who asks sees the factory's drawing beside this conversation."

/** What an agent gets when the person changes a factory by asking. */
export function factoryDraftPrompt(purpose: FactoryPurpose, folder: string): string {
  const { factory, stage, request } = purpose
  return `Change the QualityLayer factory "${factory}"${stage ? `, stage "${stage}"` : ""}:
${request.trim()}${INSTRUCTIONS}

Work only in this draft: ${folder}
It holds a copy of ${FACTORIES_REPO_DIR}/${factory}/, and may already hold changes. The App redraws it as you edit and marks what is new, changed or removed. The person saves or discards it there, so leave the repository as it is, commit nothing and start no QualityLayer task.

Read factory.yaml and the files it names first, and the repository for what a stage or check needs, such as its real commands. \`qualitylayer factory schema --list\` names the pinned schemas, \`qualitylayer component list\` the building blocks. Keep what the request does not touch, comments included.

Run \`qualitylayer factory validate ${JSON.stringify(folder)}\` in the repository after a change and fix what it reports. Then say in a few plain sentences what is different. Ask when the request leaves a real choice open.`
}

/** The first message as the conversation shows it: what the person asked, the instructions apart. */
export function readFactoryRequest(
  message: string,
): { request: string; instructions: string } | undefined {
  const end = message.indexOf(INSTRUCTIONS)
  if (end < 0 || !message.startsWith("Change the QualityLayer factory ")) return undefined
  return {
    request: message.slice(message.indexOf("\n") + 1, end),
    instructions: message.slice(end).trim(),
  }
}
