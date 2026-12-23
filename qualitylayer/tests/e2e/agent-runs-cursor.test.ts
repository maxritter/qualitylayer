import { test } from "bun:test"
import { agentJourney } from "../helpers/threeAgentRuns.ts"

test("Cursor starts with its arguments and session, ends a turn through its hooks and resumes the same session", () =>
  agentJourney("cursor"))
