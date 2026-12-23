import { pastedWords, readArtifactRequest } from "../../../core/artifact/agent-request.ts"
import { readFactoryRequest } from "../../../core/factory/draft-prompt.ts"

/** A recorded message in the person's words, with what QualityLayer told the agent beside them. */
export function askedWords(recorded: string): { words: string; instructions?: string } {
  const message = pastedWords(recorded) ?? recorded
  const asked = readFactoryRequest(message) ?? readArtifactRequest(message)
  return asked ? { words: asked.request, instructions: asked.instructions } : { words: message }
}
