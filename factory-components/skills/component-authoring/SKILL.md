---
name: component-authoring
description: Author, validate, preview, and wire reusable plan-block, check, review, and stage components under .qualitylayer/components/.
---

# Component Authoring

1. Read the pinned schemas via `qualitylayer component schema component` and `qualitylayer component schema render`.
2. Scaffold with `qualitylayer component init <name> --kind <plan-block|check|review|stage> [--tier 1|2]`.
3. Prefer Tier 1 native primitives (`text`, `key-rows`, `bullets`, `numbered`, `table`, `cards`, `checklist`, `diff`, `metrics-strip`, `diagram`, `callout`, `fold`, `tabs`, `gallery`).
4. When using Tier 2 `view.html`, always provide a complete Tier 1 `fallback` tree, use `window.ql.onState`, avoid external URLs, and declare only needed intents.
5. Validate with `qualitylayer component validate` and preview with `qualitylayer component preview` before wiring into a factory with `qualitylayer component use`.
