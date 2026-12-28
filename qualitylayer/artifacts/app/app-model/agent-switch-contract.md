# Continue in another agent

Status: Max approved the displayed `app-ui-14-2` design on 16 November 2026, revision `75445da8a5ad7345e3ce5563032658adc48ddfbd38f0ba2355b12af811607ee4`. Implemented in `AgentSwitch.tsx` and shipped in v14.2+.

The current task's agent controls offer deliberate continuation in another installed native agent. When the App's session has stopped, Continue previous session is the main button (the session that knows the work goes on), with Continue in another agent… and Read previous conversation as quiet links under it. Where the native conversation cannot continue, Continue in another agent… is the main button. The chooser reuses the launch agent, model and effort controls and the agent's native permission choices. Bypass requires explicit confirmation for this new conversation. The checkout stays visible and unchanged.

The existing Stop owner must confirm that the old generation has ended before Start can launch the replacement. An incomplete or failed Stop starts nothing. Cancel before Start prevents the replacement; a failed Start keeps the choices and the stopped session's history. No other agent is selected or started as a fallback. Launch choices affect this conversation only, without changing global profiles or saved defaults.

The replacement starts a new native conversation on the same task and checkout. The Plan, answers, current work and approval records retain their identities and authority. Existing build handoff and approval requirements are not bypassed. The previous conversation opens through the existing read-only history surface: no composer, resume, settings or agent-switch action can control it there. Current native-session and generation checks still own control.

When the latest session has stopped, Read previous conversation opens that session read-only. Its Agent controls still list the task's earlier conversations. Choosing one shows that conversation and its own agent label read-only. Current agent returns to the stopped session's recovery controls.

An agent that is on the task without a session of this App is named in the panel instead of a plain start: “Claude Code works on this task”, “waits in its own window” or “waits for its limit to reset”, with one line, and the start is folded under Start another agent here. When that agent stopped, the panel says so and that the work so far is kept, and the start stands open: Continue here for the same agent, Start here for another.

Archived tasks, historical seven-step tasks, unsupported hosting and non-task or outside sessions keep their existing read-only or supported continuation paths. This introduces no migration, new workflow stage, background quota retry or provider fallback. A quota-related stop uses the same deliberate choice; only actual reported errors are shown.

The sidebar reserves at least one control's width and grows to fit both the agent-switch action and the existing session menu. Both controls retain their natural width and complete hit targets; neither is clipped or shrunk into the other.
