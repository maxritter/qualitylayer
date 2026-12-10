---
name: ql-artifact
description: 'Create, open, edit, review, rename, copy, archive, or delete QualityLayer artifacts and address artifact feedback (standalone or workflow drafts). Does not start a coding workflow.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer artifacts

The binary: `{{QUALITYLAYER_BIN}}`. Use this path for `qualitylayer` commands.

Read `qualitylayer artifact guide` once before authoring or editing an artifact; for an audit, read `qualitylayer artifact guide review`.

## Managing drafts and Library artifacts

- **List & inspect:** `qualitylayer artifact list` finds task drafts (`artifacts/`), project drafts (`docs/artifacts/`), and lasting Library artifacts (`.qualitylayer/artifacts/`). `qualitylayer artifact inspect <name> [--project]` reads source, metadata, and revision.
- **Create & open:** `qualitylayer artifact new <name> [--purpose "<line>"] [--project] [--wire] [--folder] [--on <artifact>[/<page>]]` (writes to the active task's `artifacts/` when a task is open, or to project drafts in `docs/artifacts/` when no task is open or `--project` is passed). Open the exact page and section with `qualitylayer artifact open <name> [--project] [--page <page>] [--section <id-or-label>] [--browser]`. In Terminal mode, use `qualitylayer artifact show <name> --terminal`.
- **Delete:** remove any task or `--project` draft cleanly with `qualitylayer artifact delete <name> [--project]` (no `--if-match` required unless guarding concurrent writes; deletes whole folder drafts unless `--page` is passed). For lasting Library artifacts, use `qualitylayer artifact library <inspect|rename|copy|archive|restore|delete> <name> --if-match <revision>`. Deleting an artifact never touches application source.
- **Check & screenshot:** verify with `qualitylayer artifact check <name> --render` and `qualitylayer artifact shot <name> --matrix`. Refresh drifted tokens with `qualitylayer artifact tokens <name> --refresh --if-match <revision>`.
- **Review:** before presenting a finished design, run `qualitylayer artifact review <name> [--page <page>] [--request "<what was asked for>"]`, hand the brief to a fresh subagent if requested, record with `--done --report <file>`, and fix findings in one batch.

## Models & workflow parity

When implementation is covered by a project's lasting App, backend, workflow, or website artifact, update the lasting model and implementation in the same change, verify parity against actual rendered states or contracts, and pass the project's model checks.

Load `ql-workflow` only when the person asks for a planning/build workflow.
