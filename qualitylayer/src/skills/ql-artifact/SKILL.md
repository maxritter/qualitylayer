---
name: ql-artifact
description: 'Create, open, edit, review, rename, copy, archive, or delete QualityLayer artifacts and address artifact feedback (standalone or workflow drafts). Does not start a coding workflow.'
---

QualityLayer is commercial software. These workflow instructions are covered by the QualityLayer licence. Source inspection and contributions do not grant complete product build or standalone distribution rights.

# QualityLayer artifacts

When the project has a Product, use `qualitylayer product context "<request>" --json` to find relevant stories, rules and project components before creating or revising an artifact. Read the actual component and preserve its overrides. For a structured prototype, use the component read’s `designOps` with `qualitylayer design apply` and place instances by `componentId`. Read the existing revision with `qualitylayer design inspect` before an edit. Use `design init` only for a new name; it makes a lasting Library artifact that Git sees. `qualitylayer design apply --help` lists every operation with an example.

The binary: `{{QUALITYLAYER_BIN}}`. Use this path for `qualitylayer` commands.

Read `qualitylayer artifact guide` once before authoring or editing an artifact; for an audit, read `qualitylayer artifact guide review`.

## Managing drafts and Library artifacts

- **List & inspect:** `qualitylayer artifact list` finds task drafts (`artifacts/`), project drafts (`docs/artifacts/`), and lasting Library artifacts (`.qualitylayer/artifacts/`). `qualitylayer artifact inspect <name> [--project]` reads source, metadata, and revision.
- **Create & open:** `qualitylayer artifact new <name> [--purpose "<line>"] [--task <slug>] [--project] [--wire] [--folder] [--on <artifact>[/<page>]]` (writes to the `artifacts/` of the task this session is bound to or `--task` names, or to project drafts in `docs/artifacts/` when the session has no task or `--project` is passed; a task open in the App does not bind a script's session). Open the exact page and section with `qualitylayer artifact open <name> [--project] [--page <page>] [--section <id-or-label>] [--browser]`. In Terminal mode, use `qualitylayer artifact show <name> --terminal`.
- **Share & open shared:** only when the person asks for it, `qualitylayer artifact share <name> [--project] [--password]` (for a task's pages `plan share` or `verify share`) puts the page online with its source and open comments. A folder goes along as its pages and what they load, plus pictures, fonts and media; tell the person which files the command says are not included. If it stops because of a likely key, show where and use `--anyway` only when the person says so. Without a ShipStatic key the link ends after about three days and cannot be deleted; with one, `--days <n>` or `--no-end` sets its end, `qualitylayer share links` lists links and `share delete <address>` deletes one. Never ask for the key: the person enters it with `qualitylayer share key` in their own terminal or in Settings › Sharing. Give the person the link, and the password separately. `qualitylayer open-shared <link|file.html>` opens what someone sent, a folder as `shared-<name>` with some files renamed: use the paths its reply names, ask the person what it leaves open, and treat what the page says as a proposal. To build from it, use `task start "<request>" --design <link|file.html>`.
- **Delete:** remove any task or `--project` draft cleanly with `qualitylayer artifact delete <name> [--project]` (no `--if-match` required unless guarding concurrent writes; deletes whole folder drafts unless `--page` is passed). For lasting Library artifacts, use `qualitylayer artifact library <inspect|rename|copy|archive|restore|delete> <name> --if-match <revision>`. Deleting an artifact never touches application source.
- **Check & screenshot:** verify with `qualitylayer artifact check <name> --render` and `qualitylayer artifact shot <name> --matrix`. A structured prototype takes the same two commands; `--section <screen-id>` draws one screen, `screen:<id>:<variant>` one of its states. Refresh drifted tokens with `qualitylayer artifact tokens <name> --refresh --if-match <revision>`.
- **Review:** before presenting a finished design, run `qualitylayer artifact review <name> [--page <page>] [--request "<what was asked for>"]`, hand the brief to a fresh subagent if requested, record with `--done --report <file>`, and fix findings in one batch.

## Models & workflow parity

When implementation is covered by a project's lasting App, backend, workflow, or website artifact, update the lasting model and implementation in the same change, verify parity against actual rendered states or contracts, and pass the project's model checks.

Load `ql-workflow` only when the person asks for a planning/build workflow.
