// All workflows (Needs you, Running) for the QualityLayer Herdr panel.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { elapsed, projectFirst, stepStatus } from "./model.js";
import { AGENT_COLOR, Icon, SectionHeader, Spinner, marks, statusColor, text } from "./ui.js";

/** Plan, Implement, Verify as three small discs: green done, the current one by who owns it. */
function miniRail(t, row, needsYou) {
  const now = { step: row.stage, who: needsYou ? "you" : "agents" };
  return h_flex()
    .flex_none()
    .items_center()
    .gap(3)
    .children(
      [0, 1, 2].map(i => {
        const status = stepStatus(now, i);
        const color = statusColor(t, status);
        const disc = div().size(7).rounded(4).flex_none();
        return status === "next" ? disc.border_1().border_color(color) : disc.bg(color);
      }),
    );
}

function workflowRow(t, row, { needsYou, here, projectName, now, onOpen }) {
  const elsewhere = projectName && row.project && row.project.toLowerCase() !== projectName.toLowerCase();
  return v_flex()
    .id(`ql-wf-row-${row.id}`)
    .w_full()
    .gap(3)
    .px(10)
    .py(8)
    .rounded(8)
    .cursor_pointer()
    .hover(el => el.bg(t.hover))
    .on_click((_e, cx) => onOpen(row.id, cx))
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(8)
        .child(div().size(7).rounded(4).flex_none().bg(AGENT_COLOR[row.agent] ?? t.muted))
        .child(text(row.title, t.foreground, 13.5).font_medium().truncate().flex_1().min_w(0).tooltip(row.title))
        .child(text(elapsed(row.since, now), t.dim, 11.5).flex_none().whitespace_nowrap()),
    )
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(7)
        .child(miniRail(t, row, needsYou))
        .child(text(row.words, t.muted, 12).truncate().flex_1().min_w(0))
        .when(Boolean(elsewhere), el => el.child(text(row.project, t.dim, 11.5).truncate().flex_none().max_w(150)))
        .when(here, el => el.child(Icon("square-terminal", 12, marks(t).accent))),
    );
}

function section(t, label, rows, dotColor, ctx) {
  if (rows.length === 0) return null;
  return v_flex()
    .w_full()
    .gap(2)
    .child(SectionHeader(label, { count: rows.length, dotColor }))
    .children(rows.map(row => workflowRow(t, row, { ...ctx, here: row.id === ctx.hereId })));
}

export function renderBoardView(t, opts) {
  const { board, projectName, onOpenTask, onOpenApp } = opts;
  if (board === null) {
    return h_flex().w_full().py(14).items_center().gap(8).child(Spinner(13)).child(text("Loading workflows…", t.muted, 12.5));
  }
  const m = marks(t);
  const ctx = { needsYou: false, hereId: board.here ?? null, projectName, now: Date.now(), onOpen: onOpenTask };
  const needs = projectFirst(board.needs, projectName);
  const running = projectFirst(board.running, projectName);
  const ready = Number(board.readyCards) || 0;
  const parts = [
    section(t, "NEEDS YOU", needs, m.amber, { ...ctx, needsYou: true }),
    section(t, "RUNNING", running, m.accent, ctx),
  ].filter(Boolean);
  return v_flex()
    .w_full()
    .gap(14)
    .when(parts.length === 0, el =>
      el.child(text("Nothing waits for you, and no agent is working.", t.muted, 12.5)),
    )
    .children(parts)
    .when(ready > 0, el =>
      el.child(
        h_flex()
          .id("ql-board-ready")
          .w_full()
          .items_center()
          .gap(6)
          .px(10)
          .py(7)
          .rounded(8)
          .cursor_pointer()
          .hover(h => h.bg(t.hover))
          .on_click(() => onOpenApp())
          .child(text(`Board · ${ready} ready`, t.muted, 12.5).flex_1())
          .child(Icon("arrow-up-right", 12, t.dim)),
      ),
    );
}
