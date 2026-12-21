---
name: factory-authoring
description: Scaffold, validate, preview, and wire Open Factory Spec v0.2.0 factories and QL Component Protocol v1.0.0 components.
---

# Factory and Component Authoring

1. Inspect the pinned schemas via `qualitylayer component schema` before authoring YAML or JSON.
2. Scaffold under `.qualitylayer/factories/<name>/` or `.qualitylayer/components/<name>/` using `qualitylayer component init`.
3. For thin overlays of the built-in workflow, use `blueprint.extends: ql/standard` with `blueprint.x-qualitylayer.requires: "^1"`.
4. Always run `qualitylayer component validate` and `qualitylayer component preview` before wiring with `qualitylayer component use`.
5. Never write credentials, personal memory records, Bypass flags, or automatic push/merge commands into shared factory or component files.
