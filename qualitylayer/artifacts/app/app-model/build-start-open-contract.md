# Start the build: open setup

Approved29October2026, before production implementation. Max requested the same
visible form structure as the planning start card, with implementation-specific
model roles and approved the displayed revision with a compact Agent selector.

- Agent is a compact selector, matching the planning form. Run location follows
  immediately. Lead model, effort and subagent default form one open group. The lead's
  model and effort stay beside each other; the helper model is adjacent on wide
  layouts and wraps below on narrow ones. No Options disclosure hides them.
- One short line explains the roles. Change defaults keeps its existing Settings
  destination. Other agents retain their real capabilities; no Claude-specific
  subagent override is invented for Codex, Pi or OpenCode. Unsupported helper
  selectors are omitted. Outside-terminal mode shows the prompt and files instead
  of model choices that only apply to managed App sessions.
- Included documents/artifacts, attachments, run location and branch stay visible.
  The file list itself remains an on-demand popover, as in the planning form.
  Existing checkout/dirty-file rules are unchanged and their applicable message
  remains beside the branch choice.
- Cancel and the location-specific primary action stay in the dialog footer.
  Short windows scroll the body while keeping those actions available. Escape,
  focus containment, keyboard selectors and both themes follow LaunchCard.

## Compact revision (31 October 2026)

Approved by Max with the UI review. At 1024 x 720 the card was 858 px tall and
Start sat 180 px below the window; it is now about 585 px and Start is fully visible.

- Where the agent runs leads and is one line per card: icon and name, with
  "Default" on the App. The sentence ("Questions and feedback happen here / there")
  is the tooltip and the radio's accessible description.
- Agent | Lead over Subagent default | Effort in a 2 x 2 grid. Codex, Pi and OpenCode
  have no subagent field, so Effort follows Lead. One column under 380 px.
- The lead hint ("Lead coordinates; subagents build when useful.") is gone. Model
  defaults stays as a quiet link on its own right-aligned line.
- The attach limits are the Attach files button's tooltip, not a line.
- Files for implementation, Workspace and the footer are unchanged.

## Coordinator and subagent choices · 18 November 2026

For a fresh setup, Codex and Pi plan at High on GPT-6.3 Astra. Their extra planners and reviews also use Astra. Claude Code uses Opus for these roles. OpenCode starts on its own settings and recommends Astra for extra planners and reviews. A saved or explicit model choice takes precedence.

A fresh Codex build defaults to GPT-6.3 Astra for a full task and GPT-6.2 Sol
for a small change. Claude Code defaults to Opus 5.6 for a full task and Sonnet
5.6 for a small change. The saved model for each Implement role and the person's
explicit selections in the dialog take precedence over those recommendations.

Both agents use the existing Subagent model fold. GPT-6.2 Sol and Sonnet 5.6
are the respective defaults for any subagents they start. An approved small
change normally stays with one agent. A full build may delegate independent
slices. When work is tightly coupled, the lead keeps it together. The existing
Build Here action resumes the same session with its current native model and
effort. Its permissions and approval boundaries stay in force.

Preview the existing build dialog with
`build-artifacts-codex.html#build-card`, and use `size=small` for the small
change. The same Models group shows the saved roles in
`settings-models.html#models-plan-implement` with `agent=codex`.
