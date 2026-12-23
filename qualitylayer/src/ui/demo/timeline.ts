// Demo build timelines, in the shape the server returns, drawn from the v3
// prototype: one task building slice 2, one whose build session fixed a failed check itself, one
// waiting for the final approval. Every task, name and number is fictional.

import type { TreeFile } from "../../core/docs/outline.ts"
import type { Note, Timeline, TimelineSlice, TimelineTask } from "../../core/timeline.ts"

const F = (mark: TreeFile["mark"], path: string, note = ""): TreeFile => ({ mark, path, note })

function T(id: string, title: string, card: Partial<TimelineTask>, checked = false): TimelineTask {
  return {
    id,
    title,
    checked,
    state: checked ? "done" : "open",
    objective: "",
    files: [],
    testFirst: null,
    dod: [],
    proof: null,
    design: [],
    owner: null,
    userAction: null,
    ...card,
  }
}

function S(n: number, title: string, slice: Partial<TimelineSlice>): TimelineSlice {
  return {
    n,
    title,
    summary: "",
    validation: "",
    commit: null,
    tasks: [],
    ...slice,
  }
}

const test = (text: string) => ({ kind: "test" as const, text })
const ago = (minutes: number) => Date.now() - minutes * 60_000

function note(task: string | null, kind: Note["kind"], text: string, line: number): Note {
  return { task, kind, text, line }
}

const empty = {
  commits: [],
  plan: { commit: null, diff: "" },
  tries: [],
  notVerified: [],
  docsImpact: [],
  judge: null,
  prerequisites: [],
  contracts: [],
}

/** Design tokens sync: slice 1 done and checked, slice 2 building T6. */
export const tokensTimeline = (): Timeline => tokens()
/** Webhook retries: a check failed twice; the build session tries another way and goes on. */
export const webhookTimeline = (): Timeline => webhooks()
/** Rate-limit the export API: verified, waiting for the final approval. */
export const exportTimeline = (): Timeline => exports()

function tokens(): Timeline {
  return {
    ...empty,
    slices: [
      S(1, "Tokens are read from the Figma export", {
        summary:
          "The export’s colour tokens come out of the reader with their CSS names. Nothing is written yet.",
        validation: "automated: `npm test -- tests/tokens` · manual: none",
        commit: "7d41c09",
        tasks: [
          T(
            "T1",
            "Failing test: the export lists every colour token",
            {
              objective:
                "Pin what the reader must return before it exists: every colour token in the fixture export, with its Figma path and value.",
              files: [
                F(
                  "+",
                  "tests/tokens/read.test.ts",
                  "142 colour tokens, the nested groups included",
                ),
                F("+", "tests/fixtures/figma-export.json", "a trimmed copy of a real export"),
              ],
              testFirst: test(
                "`read.test.ts` expects 142 colour tokens from the fixture. It fails because `tools/tokens/read.ts` does not exist yet.",
              ),
              dod: [
                "The test fails for the right reason: the reader is missing",
                "The fixture is a trimmed copy of a real export, not written by hand",
              ],
              proof: "npm test -- tests/tokens/read.test.ts",
              design: ["Tokens come from the Figma export file, never from the API"],
            },
            true,
          ),
          T(
            "T2",
            "Read the tokens file from the Figma export",
            {
              objective:
                "Read the export’s JSON and return every colour token with its path and value. Other token types are skipped and counted.",
              files: [
                F("+", "tools/tokens/read.ts", "walks the groups at any depth"),
                F("~", "package.json", "a `tokens` script"),
              ],
              testFirst: test(
                "The T1 test, now expected to pass, and one more case: a colour group nested three levels deep.",
              ),
              dod: [
                "All 142 colour tokens come back with their values",
                "Other token types are skipped and counted, never dropped silently",
              ],
              proof: "npm test -- tests/tokens/read.test.ts",
              design: [
                "Tokens come from the Figma export file, never from the API",
                "The reader skips what it does not know, and says so",
              ],
            },
            true,
          ),
          T(
            "T3",
            "Map token names to CSS names",
            {
              objective:
                "Turn a Figma path like `color/brand/primary` into `--color-brand-primary`, the same way every time.",
              files: [
                F("+", "tools/tokens/names.ts", "kebab case, one prefix per token type"),
                F("+", "tests/tokens/names.test.ts"),
              ],
              testFirst: test(
                "`names.test.ts`: `color/brand/primary` becomes `--color-brand-primary`.",
              ),
              dod: [
                "Every fixture token gets a unique CSS name",
                "Two tokens that would get the same name fail with both paths",
              ],
              proof: "npm test -- tests/tokens/names.test.ts",
              design: ["CSS names follow the Figma path"],
            },
            true,
          ),
        ],
      }),
      S(2, "CSS variables are generated for both themes", {
        summary:
          "Each export writes a light and a dark file of CSS variables, both complete and stable byte for byte.",
        validation:
          "automated: `npm test -- tests/tokens` · manual: switch the style guide to dark",
        tasks: [
          T(
            "T4",
            "Failing test: the dark theme has every variable",
            {
              objective:
                "Pin that the dark file names every variable the light file names, before either file is generated.",
              files: [F("+", "tests/tokens/css.test.ts", "light and dark name the same variables")],
              testFirst: test(
                "`css.test.ts` compares the variable names of both files and fails because nothing writes them yet.",
              ),
              dod: ["The test fails for the right reason: no generator yet"],
              proof: "npm test -- tests/tokens/css.test.ts",
              design: ["Each theme is its own file"],
            },
            true,
          ),
          T(
            "T5",
            "Generate variables for the light theme",
            {
              objective:
                "Write `:root { --name: value }` for the light theme, in the export’s order.",
              files: [F("+", "tools/tokens/css.ts", "one declaration per token, in export order")],
              testFirst: test(
                "`css.test.ts`: the light file has 142 declarations and `--color-brand-primary: #2076c5`.",
              ),
              dod: [
                "The light file has one declaration per colour token",
                "The same export gives the same bytes",
              ],
              proof: "npm test -- tests/tokens/css.test.ts",
              design: ["Each theme is its own file", "CSS names follow the Figma path"],
            },
            true,
          ),
          T("T6", "Generate variables for the dark theme", {
            objective:
              "Write the dark theme’s file. A token with no dark value keeps its light value and is listed in the output.",
            files: [
              F("~", "tools/tokens/css.ts", "the dark values, falling back to light"),
              F("~", "tests/tokens/css.test.ts", "three cases for the fallback"),
            ],
            testFirst: test(
              "`css.test.ts`: a token without a dark value appears in the dark file with its light value and in the tool’s warning list.",
            ),
            dod: [
              "Every light variable has a dark value",
              "A token without a dark value falls back to light and is listed",
            ],
            proof: "npm test -- tests/tokens/css.test.ts",
            design: ["Each theme is its own file"],
          }),
          T("T7", "Write both files on every export", {
            objective:
              "`npm run tokens` writes `tokens.light.css` and `tokens.dark.css` in one run.",
            files: [F("+", "tools/tokens/write.ts", "both files, or neither")],
            testFirst: test(
              "`write.test.ts`: one run writes both files; a failed dark write leaves no light file.",
            ),
            dod: ["One run writes both files", "A failure leaves neither file half-written"],
            proof: "npm test -- tests/tokens",
            design: ["Each theme is its own file"],
          }),
        ],
      }),
      S(3, "The app reads colours only through variables", {
        summary: "Every hard-coded colour in the app and the admin is replaced by a variable.",
        validation: "automated: `npm run lint:colors` · manual: open the admin in dark",
        tasks: [
          T("T8", "A lint rule for hard-coded colours", {
            objective: "`npm run lint:colors` fails on any hex colour outside `tokens.*.css`.",
            files: [F("+", "tools/lint/colors.ts")],
            dod: ["0 hex colours outside the token files"],
            proof: "npm run lint:colors",
            design: ["The app reads colours only through variables"],
          }),
          T("T9", "Replace the app’s hard-coded colours", {
            objective: "Every colour in `web/` comes from a variable.",
            files: [F("~", "web/styles/app.css")],
            dod: ["Nothing imports `palette.css`"],
            proof: "npm run build",
            design: ["The app reads colours only through variables"],
          }),
        ],
      }),
    ],
    notes: [
      note(
        null,
        "baseline",
        "The style guide already failed to load in Safari on main (a CSS nesting bug). Left alone; verification checks it in Chrome.",
        8,
      ),
      note(
        "T2",
        "tactical",
        "The real export nests colour groups two levels deeper than the artifact assumed; the reader walks any depth.",
        9,
      ),
      note(
        "T5",
        "amended",
        "Each theme gets its own file, not one file with a dark media query, so the theme switch can swap files.",
        10,
      ),
    ],
    builder: {
      task: "T6",
      line: "npm test -- tests/tokens/css.test.ts · 11 of 14 pass",
      at: ago(0.1),
    },
    commits: [
      {
        sha: "7d41c09aa",
        short: "7d41c09",
        subject: "feat(tokens): read the Figma export",
        slice: 1,
        tasks: ["T1", "T2", "T3"],
        files: 6,
        paths: [],
      },
    ],
  }
}

function webhooks(): Timeline {
  return {
    ...empty,
    slices: [
      S(1, "A failed delivery is retried on a schedule", {
        summary:
          "A delivery that fails is tried again after 1, 5 and 30 minutes, and the delivery row counts the attempts.",
        validation: "automated: `npm test -- tests/webhooks` · manual: none",
        commit: "3f9e2a1",
        tasks: [
          T(
            "T1",
            "Failing test: a failed delivery is retried on the schedule",
            {
              objective:
                "Pin the schedule before any code: a delivery that fails twice arrives on the third attempt, after 1 and 5 minutes.",
              files: [
                F(
                  "+",
                  "tests/webhooks/retry.test.ts",
                  "runs on the fake clock and the shared fake queue",
                ),
              ],
              testFirst: test(
                "`retry.test.ts` fails a delivery twice and expects the third attempt at +6 minutes.",
              ),
              dod: ["The test fails for the right reason: no retry happens"],
              proof: "npm test -- tests/webhooks/retry.test.ts",
              design: ["A retry is a delayed job on the queue"],
            },
            true,
          ),
          T(
            "T2",
            "RetrySchedule with 1, 5 and 30 minute steps",
            {
              objective:
                "One place decides when the next attempt runs; a failed attempt enqueues the next one with its delay.",
              files: [
                F("+", "webhooks/retrySchedule.ts", "the schedule as one constant"),
                F("~", "webhooks/deliver.ts", "enqueues the next attempt on failure"),
              ],
              dod: ["A failed delivery is tried again after 1, 5 and 30 minutes"],
              proof: "npm test -- tests/webhooks/retry.test.ts",
              design: ["A retry is a delayed job on the queue"],
            },
            true,
          ),
          T(
            "T3",
            "Deliveries record their attempt count",
            {
              objective: "The delivery row shows how many attempts it took.",
              files: [F("~", "db/schema/deliveries.ts", "an `attempts` column")],
              dod: ["Every attempt increments `attempts`"],
              proof: "npm test -- tests/webhooks",
              design: ["Each attempt is recorded on the delivery"],
            },
            true,
          ),
        ],
      }),
      S(2, "Customers see every attempt in the delivery log", {
        summary: "The delivery drawer lists each attempt with its response.",
        validation: "automated: `npm test -- tests/delivery-log` · manual: open a delivery",
        tasks: [
          T("T4", "The attempts list in the delivery drawer", {
            objective: "The drawer shows each attempt, its response code and when it ran.",
            files: [F("~", "web/deliveries/Drawer.tsx")],
            dod: ["The drawer lists every attempt"],
            design: ["Customers see every attempt in the delivery log"],
          }),
        ],
      }),
    ],
    notes: [
      note(
        "T2",
        "tactical",
        "The schedule is one exported constant, so support can read it in one place.",
        8,
      ),
    ],
    builder: {
      task: null,
      line: "Waiting for your answer in the chat",
      at: ago(12),
    },
    commits: [
      {
        sha: "3f9e2a1bb",
        short: "3f9e2a1",
        subject: "feat(webhooks): retry a failed delivery on a schedule",
        slice: 1,
        tasks: ["T1", "T2", "T3"],
        files: 5,
        paths: [],
      },
    ],
  }
}

function exports(): Timeline {
  return {
    ...empty,
    slices: [
      S(1, "The API refuses the 61st export in a minute", {
        summary:
          "Each API key gets a budget of 60 exports a minute; above it the API answers 429 with Retry-After.",
        validation: "automated: `npm test -- tests/ratelimit.test.ts` · manual: none",
        commit: "c81f2a0",
        tasks: [
          T(
            "T1",
            "Failing test: the 61st export in a minute gets 429",
            {
              objective: "Pin the limit in a test before any code.",
              files: [
                F("+", "tests/ratelimit.test.ts", "the limit, Retry-After and one budget per key"),
              ],
              dod: ["The test fails because nothing limits the export"],
              proof: "npm test -- tests/ratelimit.test.ts",
              design: ["A budget per API key"],
            },
            true,
          ),
          T(
            "T2",
            "A budget per API key",
            {
              objective:
                "Each key may export 60 times a minute; its window starts with its first export.",
              files: [F("+", "api/ratelimit/budget.ts", "one window per key")],
              dod: ["The 61st export in a minute is refused", "Another key is untouched"],
              proof: "npm test -- tests/ratelimit.test.ts",
              design: ["A budget per API key"],
            },
            true,
          ),
        ],
      }),
      S(2, "Support raises a key’s limit in the admin", {
        summary: "A key’s limit lives with the key and is read on every export.",
        validation: "automated: `npm test -- tests/admin` · manual: raise a limit in the admin",
        commit: "a9d33c2",
        tasks: [
          T(
            "T5",
            "Limits per key, read on every export",
            {
              objective: "A raised limit applies to the next export.",
              files: [
                F("~", "db/schema/api_keys.ts", "a nullable `rate_limit` column"),
                F("+", "api/ratelimit/limits.ts", "read on every `spend()`"),
              ],
              dod: ["A raised limit applies at once", "Free-plan keys get 20 a minute"],
              proof: "npm test -- tests/ratelimit.test.ts",
              design: ["Limits live with the key and are read on every export"],
            },
            true,
          ),
          T(
            "T6",
            "The Limits page in the admin",
            {
              objective: "Support sets a key’s limit on its Limits page.",
              files: [F("~", "admin/keys/Limits.tsx", "a number field and Save")],
              dod: [
                "Saving shows “Applies to the next export”",
                "A failed save keeps the value and offers Try again",
              ],
              proof: "npm test -- tests/admin/limits.test.tsx",
              design: ["Limits live with the key and are read on every export"],
            },
            true,
          ),
        ],
      }),
    ],
    notes: [
      note(
        null,
        "baseline",
        "Two billing tests already failed on main; left alone, not part of this change.",
        8,
      ),
      note(
        "T5",
        "tactical",
        "Keys on the free plan get 20 exports a minute, not 60. The agent took the recommended way and went on.",
        9,
      ),
      note(
        "T5",
        "amended",
        "Limits live in a `rate_limit` column on `api_keys`, not in a `key_limits` table.",
        10,
      ),
    ],
    builder: { task: null, line: "Waiting for your approval", at: ago(6) },
    commits: [
      {
        sha: "c81f2a0cc",
        short: "c81f2a0",
        subject: "feat(export): a budget per API key, 429 with Retry-After",
        slice: 1,
        tasks: ["T1", "T2"],
        files: 5,
        paths: [],
      },
      {
        sha: "a9d33c2dd",
        short: "a9d33c2",
        subject: "feat(admin): raise a key’s export limit on its Limits page",
        slice: 2,
        tasks: ["T5", "T6"],
        files: 6,
        paths: [],
      },
      {
        sha: "5be20d1ee",
        short: "5be20d1",
        subject: "fix(ratelimit): read a key’s limit on every export",
        slice: null,
        tasks: [],
        files: 2,
        paths: [],
      },
    ],
    plan: {
      commit: "9c1e04b",
      diff: [
        "diff --git a/docs/plans/rate-limit-export-api/01-plan.md b/docs/plans/rate-limit-export-api/01-plan.md",
        "--- a/docs/plans/rate-limit-export-api/01-plan.md",
        "+++ b/docs/plans/rate-limit-export-api/01-plan.md",
        "@@ -14,3 +14,4 @@ ## Done means",
        " ### 1. A script cannot take the database down.",
        " ",
        "-Each API key gets at most 60 exports a minute; the 61st gets 429 with Retry-After.",
        "+Each API key gets at most 60 exports a minute, 20 on the free plan; above that the API",
        "+answers 429 with Retry-After.",
        "",
      ].join("\n"),
    },
    tries: [
      {
        title: "A script that exports too fast is slowed down",
        what: "Start the API and send 61 exports in a minute with one key.",
        command:
          'for i in $(seq 61); do curl -s -o /dev/null -w "%{http_code} " -H "Authorization: Bearer $KEY" localhost:3000/v1/export; done',
        expected: "Sixty 200s, then 429 with Retry-After.",
        saw: "200 200 … (60 × 200) 429, retry-after: 17 — `evidence/it1-scenario-1.txt`",
        evidence: ["evidence/it1-scenario-1.txt"],
      },
      {
        title: "Raise a key’s limit in the admin",
        what: "Open Admin → Keys → k_live_42 → Limits, set 120, save, and export again.",
        command: null,
        expected: "The next export uses the new limit, with no restart.",
        saw: "100 exports returned 200 after the save — `evidence/it1-scenario-2.txt`",
        evidence: ["evidence/it1-scenario-2.txt"],
      },
      {
        title: "The Limits page on a phone",
        what: "Open the same page on your phone.",
        command: null,
        expected: "The number field and Save fit the screen.",
        saw: "Not checked: the agent has no phone to drive.",
        evidence: [],
      },
    ],
    notVerified: [
      "The Limits page on a phone: the checks used a desktop browser only.",
      "The changelog: no entry yet; it is written with the release.",
    ],
    docsImpact: ["`docs/api/export.md`: the rate limit and its headers."],
    prerequisites: [],
    contracts: [
      { name: "A budget per API key", section: "System design", tasks: ["T1", "T2"] },
      {
        name: "Limits live with the key and are read on every export",
        section: "Program design",
        tasks: ["T5", "T6"],
      },
    ],
  }
}
