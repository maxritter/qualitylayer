# QL Component Protocol v1.0.0

Normative specification for reusable QualityLayer Factory components (`protocol: 1`) built on **Open Factory Spec v0.2.0** and **QualityLayer Factory Profile v1.0.0** (`x-qualitylayer.profile: 1`).

## 1. Component identity and folder layout

A component is a directory containing `component.yaml` (`../schemas/component.schema.json`). Identity is path-derived:

| Reference | Location | Origin |
| :--- | :--- | :--- |
| `ql/<family>/<name>` | `factory/<dir>/<name>/` (bundled into the QualityLayer binary) | `builtin` |
| `local/<name>` | `<checkout>/.qualitylayer/components/<name>/` (shared via Git) | `local` |
| `<alias>/<name>` | `<checkout>/.qualitylayer/components/@<alias>/<name>/` (reserved; no command imports components yet) | `import` |

Reserved namespaces: `ql`, `local`, `warp`, `team`. `name` in `component.yaml` MUST equal its containing directory name.

Fixed sidecar filenames (manifests never declare arbitrary file paths):

| Sidecar | Purpose |
| :--- | :--- |
| `data.schema.json` | Bounded JSON Schema Draft 2020-12 (`<= 64 KiB`, no remote `$ref`) for structured renderers |
| `example.json` | Sample data validated against `data.schema.json` (powers Studio live preview) |
| `example-result.json` | Sample check output validated against `check-result.schema.json` |
| `prompt.md` | Agent instructions for `stage` components and for Plan, build and verify blocks |
| `stage.yaml` | OFS leaf stage definition (without `worker`, `prompt`, `to`) for `stage` components |
| `brief.md` | Review rubric for agent-mode `review` components |
| `SKILL.md` | Agent Skill body for `skill` components |
| `factory.yaml` | OFS factory definition for `blueprint` components |
| `view.html` | Self-contained HTML view (`<= 512 KiB`) for Tier 2 renderers |

## 2. Catalog kinds

- `plan-block`: Composable Plan section (`op: "component"` in `x-qualitylayer.sections`).
- `check`: Deterministic 0-token verification step usable in `suite.steps[]`.
- `review`: Independent review block (`mode: "agent"` or `mode: "command"`).
- `stage`: Reusable stage archetype (`stage.x-qualitylayer.component`), copied into a factory by `component use`.
- `build-block`, `verify-block`: Your own instructions for a stage that lists the block under `x-qualitylayer.blocks`: its `prompt.md`, or its `description` without one. None are built in.
- `skill`, `blueprint`: OFS-native skills and blueprints.

## 3. Document-first rendering (Tier 1 & Tier 2)

Documents stay plain, human-readable Markdown in Git, CLI, print, PDF, and shared artifacts. Structured data arrives via `data.source`: `"markdown"` (native section Markdown), `"fence"` (a single `ql-data` JSON fence, `<= 24 KiB`), or `"file"` (`data/<stage>.json`, `<= 256 KiB`). Missing or invalid data falls back locally to readable Markdown and never blanks a section or blocks approval.

### Tier 1 (Declarative native primitives)
Declared under `render: { tier: 1, tree: RenderNode[] }` (`../schemas/render.schema.json`). Uses RFC 6901 JSON Pointers (`from`, `when`) across 14 native primitives: `text`, `key-rows`, `bullets`, `numbered`, `table`, `gallery`, `fold`, `cards`, `checklist`, `diff`, `metrics-strip`, `diagram`, `callout`, and `tabs`. Zero HTML, zero JavaScript, zero external URLs.

### Tier 2 (Sandboxed `view.html` + `ql:component-v1` bridge)
Declared under `render: { tier: 2, fallback: RenderNode[], height?, intents? }`. Every Tier 2 component MUST declare a Tier 1 `fallback` tree used for print, PDF export, CLI, PR bodies, approval confirmation modals, and crash/flood recovery.

Host isolation requirements:
- `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={...} />` — never `allow-same-origin`, `allow-top-navigation`, `allow-popups`, or `allow-forms`.
- No-network CSP placed first in `srcDoc`:
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; navigate-to 'none'`.
- Host injects `STILL_GUARD`, validated `--ql-*` tokens from `tokens.json`, a per-mount correlation token, and `bridge-client.js`.
- Messages conform strictly to `../schemas/bridge.schema.json` (`type: "ql:component-v1"`). Host enforces `event.source === iframe.contentWindow`, exact `mount`, monotone `seq`, `<= 8 KiB` frame messages, `20 msg/s` (burst `40`), `2 intents/s`, and `<= 5` runtime errors per mount.
- Allowlisted intents: `open-file`, `open-anchor`, `select-item`, `stage-feedback-note`. No bridge message can approve a gate, mutate task state, or read outside its projected `data`.

## 4. Deterministic checks and reviews (`ql-check-result/v1` & SARIF 2.1.0)

Commands run with a scrubbed minimal environment (`PATH`, `HOME`, `LANG`, `TMPDIR`, non-secret `QL_*`, and manifest-declared `env` names only) and process-group teardown on timeout or cancellation. Output formats:

1. `ql-check-result/v1` (`../schemas/check-result.schema.json`) on `stdout` or `{out}`.
2. `sarif-2.1.0` validated strictly offline with checkout-relative path confinement, ANSI/bidi stripping, and secret redaction.
3. `exit-code` (`0` passed, non-zero failed).

`unverified` is engine-assigned only: contradictory exit codes, non-empty `notChecked`, timeouts, oversized output (`> 4 MiB`), or malformed JSON/UTF-8 are never recorded as passed.

A check whose verdict rests on files that Git may ignore names them in `inputs`, each with its digest. Once one of them changes, the result no longer stands and the check runs again.

## 5. Trust and authority boundaries

- Built-in `ql/*` components ship verified inside the signed QualityLayer binary (`factory/index.json`).
- Commands of local `.qualitylayer/components/<name>/` run when a person starts a task with a factory that uses them. Tier 2 views render only inside the isolation of section 3.
- A trigger of a repository's factory runs only once a person switched it on, on this computer, for this definition: `~/.qualitylayer/projects/<repoId>/factories.local.json` (`../schemas/local-state.schema.json`), never a file in Git.
- No component can declare a `final` gate, a `publish` gate, `skipWhen`, an outward action, or Bypass permissions.
- Personal (`Yours`) memory records never enter component previews, Tier 2 messages, check environments, or Git-shared exports.
