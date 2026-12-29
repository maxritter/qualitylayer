// What a stage shows in the Herdr panel: at a stop its opening words, QualityLayer's facts line, the
// rows of proof and the way to the page; in a working stage the App's own list of what agents do. The
// server sends the words, this file only draws them.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as api from "./api.js";
import { codeWords, openWords } from "./model.js";
import { Button, Icon, Spinner, StatusDisc, marks, text } from "./ui.js";

/** A muted one-line note for a stage with nothing to show yet. */
export const note = (t, words) => text(words, t.muted, 12.5);

function toggleRow(panel, key, cx) {
  panel.expanded[key] = !panel.expanded[key];
  cx.notify();
}

const ending = (t, words, size) => text(words, t.dim, size).flex_none().max_w(170).truncate();

function partRow(t, part) {
  return h_flex()
    .w_full()
    .items_center()
    .gap(7)
    .h(22)
    .child(StatusDisc(t, part.mark, 12))
    .child(text(part.title, part.mark === "done" ? t.muted : t.foreground, 12.5).truncate().flex_1().min_w(0));
}

/** One closed row: a mark, the name, where it stands. A row with parts opens to them. */
function stageRow(t, panel, key, row) {
  const expandable = row.parts.length > 0;
  const open = expandable && panel.expanded[key] === true;
  return v_flex()
    .w_full()
    .child(
      h_flex()
        .id(`ql-row-${key}`)
        .w_full()
        .items_center()
        .gap(8)
        .px(6)
        .h(28)
        .rounded(6)
        .when(expandable, el =>
          el.cursor_pointer().hover(h => h.bg(t.hover)).on_click((_e, cx) => toggleRow(panel, key, cx)),
        )
        .child(StatusDisc(t, row.mark))
        .child(text(row.title, t.foreground, 13).truncate().flex_1().min_w(0).tooltip(row.title))
        .when(row.words !== "", el => el.child(ending(t, row.words, 12).tooltip(row.words)))
        .when(expandable, el => el.child(Icon(open ? "chevron-down" : "chevron-right", 12, t.dim))),
    )
    .when(open, el => el.child(v_flex().w_full().pl(28).pb(4).gap(1).children(row.parts.map(part => partRow(t, part)))));
}

function rowsView(t, panel, stage, taskId) {
  const { title, count, rows } = stage.rows;
  return v_flex()
    .w_full()
    .gap(4)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(8)
        .child(text(title, t.foreground, 13).font_medium())
        .when(count !== "", el => el.child(text(count, t.muted, 12.5))),
    )
    .child(
      v_flex()
        .w_full()
        .gap(1)
        .children(rows.map(row => stageRow(t, panel, `${taskId}:${stage.id}:${row.key}`, row))),
    );
}

/** QualityLayer's own line: what is proven, and what the person should know before they approve. */
function factsLine(t, facts) {
  return h_flex()
    .w_full()
    .items_start()
    .gap(8)
    .px(10)
    .py(8)
    .rounded(8)
    .bg(t.surface)
    .child(h_flex().h(18).items_center().child(StatusDisc(t, facts.mark)))
    .child(text(facts.words, t.foreground, 13).font_medium().flex_1().min_w(0));
}

function openRow(t, view, stage) {
  // A decision the panel has no buttons for is taken on the page itself.
  const decide = stage.current && view.needsYou && view.turn === "agents";
  return h_flex()
    .w_full()
    .items_center()
    .gap(8)
    .child(
      Button("ql-open-page", {
        label: openWords(stage),
        icon: "arrow-up-right",
        size: "sm",
        variant: decide ? "primary" : "secondary",
        onClick: () => void api.openRoute(stage.route),
      }),
    )
    .when(view.files > 0, el =>
      el.child(div().flex_1()).child(text(codeWords(view.files), t.muted, 12.5).flex_none().whitespace_nowrap()),
    );
}

/** Nothing to list yet: said once, and only where no line says already what the agents do. */
function emptyWords(view, stage) {
  if (stage.lead.length > 0) return null;
  if (stage.kind === "stop") return stage.facts ? null : "Nothing is written here yet.";
  if (stage.mark === "next") return "Not started yet.";
  return stage.current && view.words ? null : "Nothing is recorded for this stage.";
}

export function renderStage(t, view, panel, stage) {
  const empty = stage.rows === null ? emptyWords(view, stage) : null;
  return v_flex()
    .w_full()
    .gap(12)
    .when(stage.lead.length > 0, el =>
      el.child(v_flex().w_full().gap(4).children(stage.lead.map(line => text(line, t.foreground, 13)))),
    )
    .when(stage.facts !== null, el => el.child(factsLine(t, stage.facts)))
    .when(stage.rows !== null, el => el.child(rowsView(t, panel, stage, view.task.id)))
    .when(empty !== null, el => el.child(note(t, empty)))
    .child(openRow(t, view, stage));
}

/** A line while the agents work: blue spinner, or a red dot when they stopped. */
export function nowLine(t, view) {
  const current = view.stages.find(stage => stage.current);
  if (view.needsYou || !view.words) return null;
  const lead = current?.mark === "stopped" ? StatusDisc(t, "stopped", 12) : Spinner(12, marks(t).accent);
  return h_flex()
    .w_full()
    .items_center()
    .gap(8)
    .child(lead)
    .child(text(view.words, t.muted, 12.5).truncate().flex_1().min_w(0));
}
