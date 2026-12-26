---
name: component-authoring
description: Author, validate, preview, and wire reusable plan-block, check, review, and stage components under .qualitylayer/components/.
---

# Component Authoring

1. Read the pinned schemas via `qualitylayer component schema component` and `qualitylayer component schema render`.
2. Look for a built-in first (`qualitylayer component list`): Plan blocks `threat-matrix`, `performance-budget`, `release-notes-preview`, `blast-radius-map`, `migration-rollback`; checks `compare-with-base`, `flake-soak`, `bundle-budget`, `migration-dry-run`, `docs-links`, `a11y-contrast` and the scanners; reviews `api-breaking`, `deslop-copy`, `performance`; stages `triage`, `docs-sync`. Eject one with `--from ql/<family>/<name>` to adapt it.
3. Scaffold with `qualitylayer component init <name> --kind <plan-block|check|review|stage> [--tier 1|2]`.
4. Prefer Tier 1 native primitives (`text`, `key-rows`, `bullets`, `numbered`, `table`, `cards`, `checklist`, `diff`, `metrics-strip`, `diagram`, `callout`, `fold`, `tabs`, `gallery`).
5. A check prints one `ql-check-result/v1` object: `passed`, `failed`, `unavailable` (could not run) or `not-needed` (nothing of its kind changed); never report an unchecked input as passed. Declare `params` for values a factory passes with `with:`.
6. A stage component's `stage.yaml` sets how it runs (`session`, `loop`, `questions`); `component use` carries those settings into the factory.
7. When using Tier 2 `view.html`, always provide a complete Tier 1 `fallback` tree, use `window.ql.onState`, avoid external URLs, and declare only needed intents.
8. Validate with `qualitylayer component validate` and preview with `qualitylayer component preview` before wiring into a factory with `qualitylayer component use`.
