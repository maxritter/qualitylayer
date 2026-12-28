// The expanded tour reuses the existing scenes; the example never starts an agent or sends anything.
(function () {
  const QL = window.QL;
  const old = Object.fromEntries(QL.ONB_STOPS.map(stop => [stop.id, stop]));
  const scene = (app, view, tab) => { app.set({ navOpen: true, railOpen: false, run: null }); app.go({ view, ...(tab ? { tab } : {}) }); };
  const Stages = QL.Stage;
  QL.Stage = ({ app }) => app.s.onbChatScene ? <QL.ChatStage app={app} /> : <Stages app={app} />;
  const planned = { ...old.questions, text: "For a planned change, answer your agent's first few questions right here." };
  const chat = {
    id: "chat", label: "Chat", icon: QL.ICON["kind.chat"], place: "chat", sel: "#chat-page .chat-body",
    text: "Work in full-screen Chat, follow the agent's task list, or convert it to a task when you want a planned change.",
    enter(app) {
      const keys = ["title", "slug", "kind", "request"], kept = Object.fromEntries(keys.map(key => [key, QL.data.task[key]]));
      Object.assign(QL.data.task, { title: "Usage export skips archived accounts", slug: "usage-export", kind: "Chat", request: "Why does the usage export skip archived accounts?" });
      QL.CHAT_TASK = true;
      app.setMoment("now", true);
      app.go({ view: "task", step: "implement" });
      app.set({ onbChatScene: true, navOpen: false, railOpen: false, agentView: "conversation", cvState: "working" });
      return () => { QL.CHAT_TASK = false; Object.assign(QL.data.task, kept); app.set({ onbChatScene: false }); };
    },
  };
  const session = {
    ...old.conversation, id: "session", label: "Conversation and Terminal", place: "session",
    text: "Read the agent's conversation, or switch to Terminal to see the same session.",
    // Hold the Agent panel open; the person may freely switch between Conversation and Terminal.
    enter(app) {
      app.setMoment("now", true); app.go({ view: "task", step: "implement" });
      app.startRun({ id: "onboarding-example", agent: "claude", title: QL.data.task.title, state: "running", perm: "own", folded: false });
      app.set({ navOpen: false, railOpen: true, railTab: "agent", agentView: "conversation" });
    },
  };
  const library = { id: "artifacts", label: "Artifacts", icon: QL.ICON.library, place: "library", sel: "#artifacts-page", text: "Keep reusable designs and documents in the Artifacts library, grouped by project.", enter: app => scene(app, "artifacts") };
  const viewer = { id: "artifact-viewer", label: "Open an artifact", icon: "maximize-2", place: "artifact-viewer", sel: "[data-testid=artifact-header]", text: "Open an artifact at full size, change its page, and give feedback on an exact spot.", enter(app) { const item = app.s.lib.find(row => row.name === "app-model") || app.s.lib[0]; if (item) QL.openLibrary(app, item); app.set({ navOpen: false, railOpen: false }); } };
  const team = { id: "team-page", label: "Team", icon: "users", team: true, place: "team-page", sel: ".qte-tabs", text: "See team questions, review requests and shared work here; each task stays with its owner.", enter(app) { const kept = app.s.licenceTier; app.set({ licenceTier: "team", cm: "team" }); scene(app, "team"); return () => app.set({ licenceTier: kept }); } };
  const settings = { id: "settings", label: "Settings", icon: "settings", place: "settings-page", sel: '[aria-label="Settings sections"] > button:last-of-type', card: "right", text: "Find agents, Usage, Memory and help in Settings.", enter: app => scene(app, "settings", "agents") };
  const end = old.home || old.sidebar || QL.ONB_STOPS.at(-1);
  // Stops the current tour no longer has (Share left with local-first) are skipped, never kept as holes.
  QL.ONB_STOPS.splice(0, QL.ONB_STOPS.length, ...[old.new, planned, old.plan, old.build, session, old.files, old.feedback, old.report, old.verify, old.review, chat, library, viewer, old.share, team, settings, end].filter(Boolean));
})();
