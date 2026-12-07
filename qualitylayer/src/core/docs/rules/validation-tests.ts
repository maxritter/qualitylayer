// A slice's Validation runs test files that exist, or that a card writes. A file neither there nor
// on any card's Files makes `check slice` fail on a path no one will create.

import { isAbsolute, join, posix } from "node:path"
import { approvedRepositoriesFromPlan } from "../../git/implement-repository.ts"
import { sliceCommands } from "../commands.ts"
import { folderDoc } from "../names.ts"
import { allTasks } from "../outline.ts"
import { type Rule, type RuleInput, verr } from "./types.ts"

/** A test file by its name: `x.test.ts`, `x.spec.tsx`, `test_x.py`, `x_test.go`. */
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.(?:go|py|rs))$/
/** A glob, an absolute or home path and a placeholder name no one file. */
const NOT_A_FILE = /^[-~/$]|[*?<>{}]/

const normalize = (path: string) => {
  const clean = posix.normalize(path)
  return clean.length > 1 && clean.endsWith("/") ? clean.slice(0, -1) : clean
}

/**
 * The test files a command names, as written and as paths from the repository root: `cd pkg && bun
 * test tests/x.test.ts` names `tests/x.test.ts` from inside `pkg`, so both places stand for it.
 */
export function testFilesIn(command: string): { token: string; places: string[] }[] {
  const folders = [...command.matchAll(/\bcd\s+([^\s&;|]+)/g)].map((m) => normalize(m[1] ?? "."))
  const found: { token: string; places: string[] }[] = []
  for (const raw of command.split(/\s+/)) {
    const token = raw.replace(/^["']|["']$/g, "")
    if (!TEST_FILE.test(token) || NOT_A_FILE.test(token)) continue
    const path = normalize(token)
    found.push({
      token,
      places: [path, ...folders.map((folder) => normalize(`${folder}/${path}`))],
    })
  }
  return found
}

async function approvedReposForRule(input: RuleInput): Promise<string[]> {
  if (!input.taskDir) return []
  const planPath = join(input.taskDir, folderDoc("plan"))
  if (!(await input.ctx.fs.exists(planPath))) return []
  const plan = await input.ctx.fs.readFile(planPath).catch(() => "")
  return approvedRepositoriesFromPlan(plan)
}

/** Whether a place is a file a card writes, in the repository's listing or on disk. */
async function placeExists(
  input: RuleInput,
  root: string,
): Promise<(places: string[]) => Promise<boolean>> {
  const declared = allTasks(input.outline()).flatMap((task) => task.files.map(normalize))
  const known = (await input.repoFiles?.()) ?? []
  const approved = await approvedReposForRule(input)
  const listed = (place: string) =>
    declared.some(
      (file) => file === place || file.endsWith(`/${place}`) || place.startsWith(`${file}/`),
    ) || known.some((file) => file === place || file.endsWith(`/${place}`))
  const checkPath = (place: string) => {
    if (isAbsolute(place)) {
      const allowed = approved.some((repo) => place === repo || place.startsWith(`${repo}/`))
      return allowed ? input.ctx.fs.exists(place) : Promise.resolve(false)
    }
    return input.ctx.fs.exists(join(root, place))
  }
  return async (places) => {
    if (places.some(listed)) return true
    const found = await Promise.all(places.map(checkPath))
    return found.includes(true)
  }
}

export const validationTestsExist: Rule = async (input) => {
  if (input.repoRoot === null) return []
  const exists = await placeExists(input, input.repoRoot)
  const errors = []
  for (const slice of input.outline().slices) {
    for (const { token, places } of sliceCommands(slice).flatMap(testFilesIn)) {
      if (await exists(places)) continue
      errors.push(
        verr(
          slice.line,
          "validation-tests-exist",
          `slice ${slice.n}'s Validation runs \`${token}\`, which does not exist and no card lists in Files`,
          "run a test file that exists, or list this one on the card that writes it",
        ),
      )
    }
  }
  return errors
}
