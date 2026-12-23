// The workflow detail of the Herdr panel: a compact header with a clickable rail of the task's stages,
// the question card, the shown stage's live body and the sticky approval footer.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as api from "./api.js";
import { answerBody, gateBody, planPrimary, railLabels, shownStage, takeAllBodies } from "./model.js";
import { nowLine, note, renderStage } from "./views-steps.js";
import { AGENT_COLOR, Button, Icon, IconButton, StatusDisc, TextArea, marks, statusColor, text } from "./ui.js";

/** What a stage is, by its kind; a factory may call it anything. */
const STAGE_ICON = {
  plan: "file-text",
  build: "code-2",
  checks: "list-todo",
  reviews: "message-square-diff",
  verify: "shield",
  review: "message-square-diff",
  stage: "circle-check",
};

/** The task's stages as clickable columns: the shown one is filled, its status colors sit on the bar. */
function stageRail(t, view, panel, shown) {
  const labels = railLabels(view.stages, shown);
  return h_flex()
    .w_full()
    .gap(4)
    .children(
      view.stages.map((stage, i) => {
        const color = statusColor(t, stage.mark);
        const on = stage.id === shown?.id;
        const fg = stage.mark === "next" ? t.muted : t.foreground;
        return v_flex()
          .id(`ql-stage-${stage.id}`)
          .when(labels[i] !== "", el => el.flex_1().min_w(0))
          .when(labels[i] === "", el => el.flex_none().w(40))
          .rounded(6)
          .cursor_pointer()
          .tooltip(stage.label)
          .accessibility_label(stage.label)
          .when(on, el => el.bg(t.selected))
          .when(!on, el => el.hover(h => h.bg(t.hover)))
          .on_click((_e, cx) => panel.browse(view.task.id, stage.id, cx))
          .child(
            h_flex()
              .w_full()
              .items_center()
              .justify_center()
              .gap(5)
              .px(4)
              .h(30)
              .child(Icon(stage.mark === "done" ? "check" : (STAGE_ICON[stage.surface] ?? "circle-check"), 13, color))
              .when(labels[i] !== "", el => el.child(text(labels[i], fg, 12.5).font_medium().truncate().min_w(0))),
          )
          .child(div().w_full().h(2).rounded(1).bg(stage.mark === "next" ? t.border : color));
      }),
    );
}

/** The follow/pin switch: pinned keeps this workflow while the terminal changes; Follow goes back to the terminal's. */
function modeToggle(panel, view) {
  const pinned = panel.opened !== null;
  return Button("ql-mode", {
    label: pinned ? "Pinned" : "Follow",
    icon: "square-terminal",
    variant: pinned ? "secondary" : "ghost",
    size: "sm",
    tooltip: pinned ? "Pinned. Click to follow the focused terminal." : "Following the focused terminal. Click to pin this workflow.",
    onClick: (_e, cx) => panel.toggleMode(view.task.id, cx),
  });
}

export function taskHeader(t, view, panel, shown) {
  const meta = [view.task.agent, view.task.branch].filter(Boolean).join(" · ");
  return v_flex()
    .w_full()
    .px(10)
    .pt(8)
    .pb(8)
    .gap(6)
    .border_b_1()
    .border_color(t.border)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(6)
        .child(
          IconButton("ql-back", {
            icon: "chevron-left",
            size: 14,
            tooltip: "All workflows",
            onClick: (_e, cx) => panel.showList(cx),
          }),
        )
        .child(text(view.task.title, t.foreground, 14).font_semibold().truncate().flex_1().min_w(0).tooltip(view.task.title))
        .child(modeToggle(panel, view)),
    )
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(7)
        .px(4)
        .child(div().size(7).rounded(4).flex_none().bg(AGENT_COLOR[view.task.agent] ?? t.muted))
        .child(text(meta, t.muted, 12).truncate().flex_1().min_w(0)),
    )
    .when(view.stages.length > 1, el => el.child(stageRail(t, view, panel, shown)));
}

function choiceRow(t, { view, q, panel, open, choice: c, index: i }) {
  const m = marks(t);
  const on = open === i;
  const [fact, ...more] = String(c.detail ?? "").split(/(?<=[.;])\s+/);
  return h_flex()
    .id(`ql-choice-${i}`)
    .w_full()
    .items_start()
    .gap(10)
    .px(10)
    .py(10)
    .rounded(8)
    .border_1()
    .border_color(on ? t.border : t.background)
    .bg(on ? t.surface : t.background)
    .hover(el => el.bg(t.hover))
    .cursor_pointer()
    .on_click((_e, cx) => {
      panel.open = i;
      cx.notify();
    })
    .child(text(String(i + 1), t.muted, 13).w(14))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(4)
        .when(i === q.recommended, el => el.child(text("Recommended", m.accent, 12).font_medium()))
        .child(text(c.label, t.foreground, 14).font_medium())
        .when(Boolean(fact), el => el.child(text(fact, t.muted, 13)))
        .when(on && more.length > 0, el => el.child(text(more.join(" "), t.muted, 13)))
        .when(on, el =>
          el.child(
            h_flex().pt(6).child(
              Button(`ql-choose-${i}`, {
                label: "Choose this",
                icon: "thumbs-up",
                variant: "primary",
                size: "sm",
                busy: panel.busy === `choose-${i}`,
                onClick: (_e, cx) =>
                  void panel.move(cx, `choose-${i}`, () =>
                    api.answer(view.task.id, answerBody(q, { kind: "choice", index: i })),
                  ),
              }),
            ),
          ),
        ),
    )
    .when(!on, el => el.child(Icon("chevron-down", 14, t.dim)));
}

async function sendAllRecommended(taskId, q) {
  for (const body of takeAllBodies(q)) {
    const sent = await api.answer(taskId, body);
    if (!sent.ok) return sent;
  }
  return { ok: true };
}

export function renderQuestion(t, view, panel) {
  const q = view.question;
  const m = marks(t);
  const open = panel.open ?? q.recommended;
  const stageOpen = panel.stageOpen[view.task.id] === true;
  const stage = shownStage(view.stages, undefined);
  return v_flex()
    .w_full()
    .gap(12)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(8)
        .child(StatusDisc(t, "you"))
        .child(text(q.count > 1 ? `${q.place} / ${q.count}` : "Question", m.amber, 12.5).font_medium().flex_none())
        .child(text(q.title ?? "", t.muted, 12.5).truncate().flex_1().min_w(0))
        .when(stage !== null, el =>
          el.child(
            Button("ql-stage-under", {
              label: stageOpen ? `Hide ${stage.label}` : stage.label,
              icon: stageOpen ? "chevron-down" : "chevron-right",
              variant: "ghost",
              size: "sm",
              onClick: (_e, cx) => {
                panel.stageOpen[view.task.id] = !stageOpen;
                cx.notify();
              },
            }),
          ),
        ),
    )
    .child(text(q.question, t.foreground, 15).font_semibold())
    .when(Boolean(q.why), el => el.child(text(q.why, t.muted, 12.5)))
    .child(
      v_flex()
        .w_full()
        .gap(4)
        .children(q.choices.map((c, i) => choiceRow(t, { view, q, panel, open, choice: c, index: i }))),
    )
    .child(
      v_flex()
        .w_full()
        .gap(6)
        .child(TextArea(panel.own, 60))
        .child(
          h_flex()
            .w_full()
            .child(div().flex_1())
            .child(
              Button("ql-send", {
                label: "Send",
                size: "sm",
                busy: panel.busy === "send",
                onClick: (_e, cx) => {
                  const words = panel.own.value().trim();
                  if (!words) return;
                  void panel.move(cx, "send", async () => {
                    const sent = await api.answer(view.task.id, answerBody(q, { kind: "text", text: words }));
                    if (sent.ok) panel.own.set_value("");
                    return sent;
                  });
                },
              }),
            ),
        ),
    )
    .child(
      h_flex()
        .w_full()
        .items_center()
        .gap(8)
        .child(
          Button("ql-more", {
            label: "Tell me more",
            icon: "message-circle-question-mark",
            variant: "ghost",
            size: "sm",
            busy: panel.busy === "more",
            onClick: (_e, cx) =>
              void panel.move(cx, "more", () =>
                api.answer(view.task.id, answerBody(q, { kind: "more", text: panel.own.value().trim() })),
              ),
          }),
        )
        .when(q.takeAll.length > 1, el =>
          el.child(
            Button("ql-all", {
              label: "Use all recommended",
              icon: "chevrons-right",
              variant: "ghost",
              size: "sm",
              busy: panel.busy === "all",
              onClick: (_e, cx) => void panel.move(cx, "all", () => sendAllRecommended(view.task.id, q)),
            }),
          ),
        )
        .child(div().flex_1())
        .when(panel.saved, el =>
          el.child(h_flex().items_center().gap(4).child(Icon("check", 12, t.dim)).child(text("Saved", t.dim, 12))),
        ),
    );
}

function footer(t, buttons, panel) {
  const box = panel.feedback ? v_flex().w_full().px(14).pt(10).child(TextArea(panel.remark, 64)) : null;
  return v_flex()
    .w_full()
    .border_t_1()
    .border_color(t.border)
    .when(box !== null, el => el.child(box))
    .child(h_flex().w_full().items_center().gap(8).px(14).py(12).children(buttons));
}

function feedbackButton(send, panel) {
  return Button("ql-feedback", {
    label: "Give feedback",
    icon: "message-square-diff",
    busy: panel.busy === "changes",
    onClick: (_e, cx) => {
      const words = panel.remark.value().trim();
      if (!panel.feedback || !words) {
        panel.feedback = true;
        cx.notify();
        return;
      }
      void panel.move(cx, "changes", () => send(words));
    },
  });
}

function planAction(view, primary, words, changes) {
  if (primary.move === "changes") return changes(words);
  if (primary.move === "build-here") {
    return api.buildHere(view.task.id, { gateId: view.gateId, agent: view.buildHere.agent });
  }
  return api.decide(view.task.id, gateBody(view.gateId, "approved"));
}

export function planFooter(t, view, panel) {
  const words = panel.remark.value().trim();
  const primary = planPrimary(view.buildHere, panel.feedback && words !== "");
  const changes = remark => api.decide(view.task.id, gateBody(view.gateId, "changes", remark));
  return footer(
    t,
    [
      feedbackButton(changes, panel),
      div().flex_1(),
      Button("ql-approve", {
        label: primary.label,
        icon: "check",
        variant: "primary",
        busy: panel.busy === "approve",
        onClick: (_e, cx) => void panel.move(cx, "approve", () => planAction(view, primary, words, changes)),
      }),
    ],
    panel,
  );
}

export function verifyFooter(t, view, panel) {
  const decide = (decision, extra) => api.decide(view.task.id, { ...gateBody(view.gateId, decision), ...extra });
  return footer(
    t,
    [
      feedbackButton(remark => decide("changes", { remark }), panel),
      div().flex_1(),
      Button("ql-pr", {
        label: "Pull request",
        icon: "git-pull-request",
        busy: panel.busy === "pr",
        onClick: (_e, cx) => void panel.move(cx, "pr", () => decide("approved", { ship: "pull-request" })),
      }),
      Button("ql-approve", {
        label: "Approve",
        icon: "check",
        variant: "primary",
        busy: panel.busy === "approve",
        onClick: (_e, cx) => void panel.move(cx, "approve", () => decide("approved", { ship: "only" })),
      }),
    ],
    panel,
  );
}

const TURN_FOOTERS = {
  plan: planFooter,
  verify: verifyFooter,
};

/** The stage's live body; with a question open, the card comes first and the stage shows on request. */
function taskBody(t, view, panel, shown) {
  const id = view.task.id;
  const line = nowLine(t, view);
  const asked = view.turn === "question" && Boolean(view.question);
  const wantsStage = !asked || panel.stageOpen[id] === true || panel.browsed[id] !== undefined;
  return v_flex()
    .w_full()
    .gap(14)
    .when(line !== null, el => el.child(line))
    .when(asked, el => el.child(renderQuestion(t, view, panel)))
    .when(wantsStage, el =>
      el.child(shown === null ? note(t, "Open it in the App to read on.") : renderStage(t, view, panel, shown)),
    );
}

export function renderTaskTab(t, view, panel) {
  const shown = shownStage(view.stages, panel.browsed[view.task.id]);
  const footerFn = TURN_FOOTERS[view.turn] ?? null;
  return {
    header: taskHeader(t, view, panel, shown),
    body: taskBody(t, view, panel, shown),
    footer: footerFn ? footerFn(t, view, panel) : null,
  };
}
