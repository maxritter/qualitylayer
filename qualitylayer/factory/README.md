# QualityLayer Open Components

Open-source schemas, protocol definitions, built-in blueprints, composable building blocks, deterministic checks, review briefs, stages, skills, and conformance examples for **QualityLayer Factory Profile v1.0.0** (`x-qualitylayer.profile: 1` on **Open Factory Spec v0.2.0**) and **QL Component Protocol v1.0.0** (`protocol: 1`).

Everything under `qualitylayer/factory/` is plaintext (never `git-crypt` encrypted) and licensed under the **Apache License 2.0** (`LICENSE`), with MIT attribution for the vendored Open Factory Spec v0.2.0 schemas (`NOTICE`, `schemas/ofs-v0.2.0/LICENSE`).

## Layout

| Path | Contents |
| :--- | :--- |
| `schemas/ofs-v0.2.0/` | Pinned upstream Open Factory Spec v0.2.0 JSON Schemas (MIT, Warp) |
| `schemas/` | `x-qualitylayer.schema.json`, `component.schema.json`, `render.schema.json`, `check-result.schema.json`, `bridge.schema.json`, `imports-lock.schema.json`, `local-state.schema.json`, `standard-overlay.schema.json` |
| `protocol/` | Normative `PROTOCOL.md`, frozen `--ql-*` `tokens.json`, zero-dependency Tier 2 `bridge-client.js`, and `CHANGELOG.md` |
| `blueprints/` | Open-source factory blueprints (`standard/` = `ql/standard`) |
| `blocks/{plan,build,verify}/` | Built-in Plan, Build, and Verify building-block components (`ql/plan/*`, `ql/build/*`, `ql/verify/*`) |
| `checks/` | Built-in 0-token deterministic check components (`ql/check/*`) |
| `reviews/` | Built-in review components (`ql/review/*`) and open review briefs |
| `stages/` | Built-in reusable stage components (`ql/stage/*`) |
| `skills/` | Built-in open agent skills (`ql/skill/*`) |
| `examples/` | Conformance examples for custom Plan blocks, checks, reviews, and stages |
| `warp-factory-component-exports.yaml` | OFS v0.2.0 component export manifest |
| `index.json` | Deterministic SHA-256 catalog manifest verified by CI and `check_source_policy.py` |

## Authoring local components

Keep team-shared components in `.qualitylayer/components/<name>/` and factories in `.qualitylayer/factories/<name>/`:

```sh
qualitylayer component list
qualitylayer component schema component
qualitylayer component init snowflake-lineage --kind plan-block --tier 1
qualitylayer component validate local/snowflake-lineage
qualitylayer component preview local/snowflake-lineage
qualitylayer component use local/snowflake-lineage --factory delivery --after approach
```

To regenerate `index.json` after editing any file in this directory:

```sh
cd qualitylayer && bun run sync:components && bun run check:components
```
