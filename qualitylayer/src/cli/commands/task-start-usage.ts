// The usage of `qualitylayer task start`, which its refusals end with.

import { err, type Result } from "../../ctx.ts"

/** The parser's own flag list; `qualitylayer --help` and `task start --help` print it as is. */
export const START_USAGE =
  'usage: qualitylayer task start "<request>" [--type feature|bug|chat] [--title <words>] [--terminal | --app] [--factory <ref> [--why <sentence>]] [--card B-<n>] [--param <key>=<value>]... [--gates two-gates|verify-only|none [--asked "<their words>"]] [--from <ticket link> | --design <link|file.html> [--password-stdin]] [--plan [--agent <id>] [--model <id>] [--effort <level>] [--branch <name> | --worktree[=<name>]] [--attach <file>]...] [--planners <agent:model[:effort]>[,<agent:model[:effort]>]] · task start --from-plan <artifact|file.html|file.md|file.txt|-> [--asked "<their words to build the artifact they saw>"] [--title <words>] · task start --type review ["<pull request link>"] [--title <words>]'

export const bad = (message: string): Result<never> => err({ code: "bad_args", message })
