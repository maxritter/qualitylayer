# Native permissions in Conversation

Every supported native agent can pause for a permission or trust decision while
Conversation is open. A tool row with a spinner does not communicate that wait.
Keep Claude Code, Codex and OpenCode's supported approval transport: the person
answers the pending native request using the existing Allow and Deny controls.

When a native hook cannot carry the person's reply, expose the actual native wait
and the existing **Answer in the terminal** action. Open that run's Terminal at
the prompt, using the same handoff as startup trust. Keep Conversation available.
The native client presents and receives its own choices; QualityLayer does not
send approval keystrokes or manufacture a session-wide grant.

Codex Auto review can resolve its PermissionRequest hook without asking the person. A current working screen with the native composer shortcut hint clears only that hook-only wait through the existing settle window, including when navigation or warning hints share the footer. A live supported callback or native confirmation dialog keeps permission attention ahead of work. No Allow response, permission-mode change or workflow approval is inferred from a working screen.

The header and Conversation show a permission wait ahead of a working tool row.
A pending supported callback counts as that wait even when no terminal dialog appears.
The current run's existing attention and wait-time projection comes from its live
callback queue, not a fabricated terminal prompt. Conversation gives its unanswered
Allow/Deny cards priority immediately; the header, sidebar and existing in-app notice
use the same wait. Answered, expired, stopped and previous-generation requests clear
through existing queue changes and refreshes, without another poll or stored flag.
The existing notice opens Conversation when its callback can take the answer;
only a terminal-only request offers Open Terminal, even if both observations coexist.
An explicit Terminal answer destination keeps its existing App-notification suppression
unless an actual native terminal permission prompt is observed. A callback-only wait
remains readable in status and the open Conversation without overriding that preference.
A permission observed after the session's first prompt never switches the view.
The terminal screen showing a permission does not mean Conversation cannot answer
it: Conversation keeps the supported Allow and Deny cards, or shows **Answer in
the terminal** when only the native client can take the reply. Only the agent's
own start-up prompt (trust, login, theme, notes or bypass) before its first
prompt opens Terminal once in the visible controlling view; a view the person
chooses afterwards is kept, and read-only history never switches.

A person only allows what the App showed them whole (27 December 2026). The card and
**Answer…** show everything the call will do: what it is about, every other field of it, an empty
one too, and the folder it runs in. Characters that would hide or reorder the text are written out.

- **The rule on its button.** An allow that is remembered names exactly what it covers and for
  how long: “Allow `bun test:*` for this session”, in OpenCode “always in this project”. Where
  the App does not know the rule in full, as with Codex, there is only Allow for this once.
- **A change to a file** names every file. Where its words are not there, the card says “The
  change itself is not shown here. Read it in the terminal.” and offers **Open terminal** beside
  Allow. Where the agent would not ask there, it says only “The change itself is not shown here.”
  and has no Open terminal.
- **Too long.** Up to 20,000 characters stand there in full and scroll. A longer request shows
  no part of it: “This command is too long to show here. Read it in the terminal.” (“This
  request …” for anything but a command), with **Open terminal** and **Deny…**, without Allow.
  The server refuses an Allow for it as well, and after a minute without an answer the agent
  asks in its own window.
- **Where the agent would not ask in the terminal** there is no Open terminal, and the server
  refuses to hand the request over. Claude Code and OpenCode always ask there; Codex only when
  its session record names the person as the reviewer of that turn. A request that is too long
  then has **Deny…** only: “This command is too long to show here. This session would not ask you
  in the terminal, so you can only deny it.” When the person chose Codex's Auto review: “This
  command is too long to show here. Deny it, or this session’s automatic reviewer decides.”
- **Without an answer** the request goes where the card says: to the agent's own dialog, or to the
  automatic reviewer the person chose. Where neither is sure, every request
  that was shown in the App is refused, also when its page was closed meanwhile, and the agent reads that nobody allowed it, or that it was too long to read
  and should be done in smaller steps.
- **On request** and **Ask first** start Codex with the person as the reviewer.
- QualityLayer's own commands read “wants to run a command”, like any other.
- **Open terminal** hands such a request back to the agent, whose own dialog asks there. When
  that fails, the request stays and says “The terminal did not get this request.” with the
  reason, Try again and Deny….

A persistent in-app notice offers **Open Terminal** and clears when the prompt
clears, the generation changes, or the run ends. It goes the moment the person answers, and stays
away for a request they took to the terminal. The notice of a factory's agent opens that factory. It uses the existing managed-run
events, adds no polling and sends no Slack or email message. Hook-reported task
permission waits also appear in the existing in-app notification inbox.

Copilot's actual `permission_prompt` notification is wait evidence. Its
`permissionRequest` hook runs before native rule and bypass evaluation, so it
must not turn every automatically allowed call into a Conversation question.
The existing narrow QualityLayer command hook retains its behavior.

Native dialogs without a supported notification may be recognized from the live
terminal's bounded last rows, requiring a permission question and native choice
or confirmation controls together. Ordinary tool output, quoted history, a
working line, or elapsed time alone is not a permission request. The observer
reads after output with a bounded debounce, does not poll a quiet session, and
clears its own prompt when the live dialog disappears or the host stops.

The fallback observes all eight native agents, including Pi extension dialogs;
unknown dialog shapes remain native Terminal interactions. Tool permission
choices never approve QualityLayer's human Plan or final Review, nor authorize
pushes, merges, deployments or other sensitive operations.

A permission wait belongs to the native lead. Helper hooks cannot clear it or
hide its unresolved approval; only a resolving lead event does so. A recorded
current-stage helper that has begun work and has not completed owns background
waiting, including when it has worked longer than the UI's short heartbeat hint.
Its existing four-hour helper staleness bound still applies. Queued helpers,
completed or recorded sets and helpers from a previous stage do not purchase a
continuation. The native harness's helper completion resumes the lead.

The source demo's `?session-settings=ready` story represents a completed native
turn while its illustrative program stays open. It allows changing a session
choice, applying it and reopening the sheet with that choice retained. It starts
no native agent and establishes only the UI roundtrip; server and native PTY
fixtures establish actual permission mode changes. Ordinary demo stories retain
their existing running state and settings boundary.
