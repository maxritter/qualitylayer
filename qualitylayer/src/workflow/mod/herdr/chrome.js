// The panel's chrome: the toggle button, the tab bar, the scrolling frame, the offline notice and the
// two tabs' bodies.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { layout, run, shared } from "herdr";
import * as api from "./api.js";
import { artifactBrowserRoot, projectLabel, workflowsBadge } from "./model.js";
import { Button, EmptyState, Icon, IconButton, TabItem, text } from "./ui.js";
import { renderArtifactsView } from "./views-artifacts.js";
import { renderBoardView } from "./views-board.js";
import { renderTaskTab } from "./views-task.js";

function findLayoutNode(tree, id) {
  if (!tree || typeof tree !== "object") return null;
  if (tree.id === id) return tree;
  for (const child of tree.children ?? []) {
    const found = findLayoutNode(child, id);
    if (found) return found;
  }
  return null;
}

export function renderToggle(panel, t) {
  const node = findLayoutNode(layout(), "ql-panel");
  const open = Boolean(node && !node.hidden);
  const needs = Number(shared("ql.needsYou") ?? 0);
  const stop = (_e, cx) => cx.stop_propagation();
  const toggle = () => run("layout.toggle", { id: "ql-panel" });
  const btn = h_flex()
    .id("ql-toggle-btn")
    .h(28)
    .px(9)
    .gap(6)
    .items_center()
    .rounded(7)
    .text_size(12.5)
    .when(panel.placement === "sidebar", el => el.w_full())
    .when(open, el => el.bg(t.selected))
    .text_color(open ? t.foreground : t.muted)
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .accessibility_label(open ? "Hide QualityLayer panel" : "Show QualityLayer panel")
    .tooltip(open ? "Hide QualityLayer panel" : "Show QualityLayer panel")
    .on_mouse_down("left", stop)
    .on_click(toggle)
    .child(Icon("layers", 14, open ? t.accent : t.muted))
    .child(text("QualityLayer", open ? t.foreground : t.muted, 12.5))
    .when(needs > 0, el => el.child(div().size(6).rounded(3).bg(t.blocked ?? t.ansi3)));

  if (panel.placement === "sidebar") {
    return h_flex().size_full().px(8).items_center().child(btn);
  }
  return h_flex().size_full().pr(10).items_end().justify_end().child(
    h_flex().h(35).items_center().child(btn),
  );
}

export function tabBar(panel, t) {
  const counts = panel.view?.counts ?? null;
  const activeTaskId = panel.tab === "workflows" ? (panel.view?.task?.id ?? null) : null;
  const items = [
    { id: "workflows", label: "Workflows", icon: "list-todo", badge: workflowsBadge(counts) },
    { id: "artifacts", label: "Artifacts", icon: "shapes", badge: null },
  ];
  return h_flex()
    .w_full()
    .h(36)
    .px(8)
    .gap(2)
    .items_center()
    .border_b_1()
    .border_color(t.border)
    .children(
      items.map(spec =>
        TabItem({
          ...spec,
          active: panel.tab === spec.id,
          onClick: (_e, cx) => panel.switchTab(spec.id, cx),
        }),
      ),
    )
    .child(div().flex_1())
    .child(
      IconButton("ql-refresh", {
        icon: "refresh-cw",
        size: 13,
        spin: panel.refreshing,
        tooltip: "Refresh",
        onClick: (_e, cx) => void panel.refreshAll(cx),
      }),
    )
    .child(
      panel.docked
        ? IconButton("ql-app", {
            icon: "arrow-up-right",
            size: 13,
            tooltip: activeTaskId ? "Open this task in the App" : "Open QualityLayer App",
            onClick: () => void (activeTaskId ? api.openInApp(activeTaskId) : api.openAppHome()),
          })
        : Button("ql-app", {
            label: "App",
            icon: "arrow-up-right",
            variant: "ghost",
            size: "sm",
            tooltip: activeTaskId ? "Open this task in the App" : "Open QualityLayer App",
            onClick: () => void (activeTaskId ? api.openInApp(activeTaskId) : api.openAppHome()),
          }),
    )
    .when(panel.docked, el =>
      el.child(
        IconButton("ql-close", {
          icon: "x",
          size: 13,
          tooltip: "Hide QualityLayer panel",
          onClick: () => run("layout.toggle", { id: "ql-panel" }),
        }),
      ),
    );
}

export function frame(panel, t, header, body, footer) {
  return v_flex()
    .size_full()
    .bg(t.background)
    .child(tabBar(panel, t))
    .when(header !== null, el => el.child(header))
    .child(div().id("ql-body").flex_1().min_h(0).overflow_y_scroll().child(v_flex().w_full().p(14).gap(16).child(body)))
    .when(panel.error !== null, el =>
      el.child(h_flex().px(14).pb(8).gap(6).child(Icon("x", 13, t.ansi1)).child(text(panel.error, t.ansi1, 12))),
    )
    .when(footer !== null, el => el.child(footer));
}

export function renderOffline(panel, t) {
  return v_flex()
    .size_full()
    .bg(t.background)
    .p(16)
    .gap(12)
    .child(
      EmptyState({
        icon: "circle-check",
        title: "QualityLayer's App server is not running",
        subtitle: "Start the local server to view workflows and artifacts.",
        actions: [
          Button("ql-start", {
            label: "Start server",
            variant: "primary",
            size: "sm",
            busy: panel.busy === "start",
            onClick: (_e, cx) => void panel.move(cx, "start", async () => (await api.ensureServer(), { ok: true })),
          }),
        ],
      }),
    );
}

export function artifactsTab(panel, t) {
  const body = renderArtifactsView(t, {
    data: panel.artifactsData,
    projectName: projectLabel(panel.view, panel.artifactsData),
    showOthers: panel.showOthers,
    expandedKey: panel.expandedArtifact,
    onToggleOthers: cx => {
      panel.showOthers = !panel.showOthers;
      cx.notify();
    },
    onToggle: (key, cx) => {
      panel.expandedArtifact = panel.expandedArtifact === key ? null : key;
      cx.notify();
    },
    onOpenApp: (item, page) => void api.openArtifactInApp(item, page),
    onOpenBrowser: (item, page) => {
      const root = artifactBrowserRoot(panel.artifactsData, item, panel.folder);
      void api.openArtifactInBrowser(item, page, root);
    },
    onOpenWorkflow: (id, cx) => panel.openTask(id, cx),
  });
  return { header: null, body, footer: null };
}

export function workflowsTab(panel, t) {
  if (panel.view?.kind === "task") return renderTaskTab(t, panel.view, panel);
  const board = panel.view?.kind === "board" ? panel.view : null;
  const body = renderBoardView(t, {
    board,
    projectName: projectLabel(panel.view, panel.artifactsData),
    onOpenTask: (id, cx) => panel.openTask(id, cx),
    onOpenApp: () => void api.openAppHome(),
  });
  return { header: null, body, footer: null };
}
