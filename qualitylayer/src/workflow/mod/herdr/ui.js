// Native controls for the QualityLayer panel in Herdr.
// Adapted from herdr-ui (https://github.com/seidlr/herdr-ui), MIT licence, Copyright (c) 2026
// Herdr UI Contributors; the full notice is in NOTICE.md beside this file.
import { div, svg } from "gpui-kit";
import {
  Button as BaseButton,
  Textarea,
  h_flex,
  v_flex,
} from "gpui-base";
import { theme } from "herdr";

const ICONS = "mods/qualitylayer/icons";

export const AGENT_COLOR = {
  "Claude Code": "#d97757",
  Codex: "#2a78d6",
  Pi: "#1baf7a",
  OpenCode: "#6250d6",
  Cursor: "#5f6f82",
  Grok: "#c7407a",
  Antigravity: "#0e93a8",
  "GitHub Copilot": "#b57a00",
};

/** QualityLayer's own marks, by the panel's appearance (DESIGN.md: amber needs the person). */
export const MARKS = {
  dark: { amber: "#f7b23b", accent: "#5da3e5", pass: "#6fd39f" },
  light: { amber: "#925c05", accent: "#2076c5", pass: "#1e7a4c" },
};

/** Light when Herdr's background is bright: `theme()` carries colours, not the appearance. */
export function appearance(t = theme()) {
  const hex = String(t.background ?? "#000000").replace("#", "").slice(0, 6);
  const [r, g, b] = [0, 2, 4].map(i => Number.parseInt(hex.slice(i, i + 2), 16) || 0);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128 ? "light" : "dark";
}

export const marks = (t = theme()) => MARKS[appearance(t)];

/** Adds a two-digit hex alpha to a 6-digit `#rrggbb` color for soft tinted chips and badges. */
export function tint(hex, alpha = "22") {
  const clean = String(hex ?? "").replace("#", "");
  return clean.length === 6 ? `#${clean}${alpha}` : hex;
}

export const text = (value, color, size = 13) =>
  div()
    .text_size(size)
    .text_color(color ?? theme().foreground)
    .child(String(value ?? ""));

export function Icon(name, size = 14, color = null) {
  return svg(`${ICONS}/${name}.svg`)
    .size(size)
    .flex_none()
    .text_color(color ?? theme().foreground);
}

/** DESIGN.md's status colors: green done, blue working, amber needs you, red stopped. */
export function statusColor(t, status) {
  const m = marks(t);
  const colors = { done: m.pass, working: m.accent, you: m.amber, stopped: t.ansi1 };
  return colors[status] ?? t.dim;
}

/** A status disc: check when done, spinner while the agents work, a dot for you or stopped, a ring next. */
export function StatusDisc(t, status, size = 14) {
  const color = statusColor(t, status);
  const frame = inner =>
    div().size(size).flex_none().flex().items_center().justify_center().child(inner);
  if (status === "done") return frame(Icon("check", size - 2, color));
  if (status === "working") return frame(Spinner(size - 2, color));
  if (status === "you" || status === "stopped") return frame(div().size(7).rounded(4).bg(color));
  return frame(div().size(8).rounded(4).border_1().border_color(color));
}

export function Spinner(size = 12, color = null) {
  return Icon("loader-circle", size, color ?? theme().muted).spin(900);
}

function buttonColors(variant, t) {
  if (variant === "primary") return { bg: t.solid, fg: t.solid_foreground, border: null, hover: null };
  if (variant === "ghost") return { bg: null, fg: t.muted, border: null, hover: t.hover };
  return { bg: t.raised, fg: t.foreground, border: t.border, hover: t.hover };
}

const SIZES = {
  sm: { h: 26, px: 8, text: 12, icon: 13, gap: 5, rounded: 6 },
  md: { h: 32, px: 11, text: 13, icon: 14, gap: 6, rounded: 6 },
};

/** A button: secondary by default, `primary` for the step's main move, `ghost` for links. */
export function Button(id, { label, variant = "secondary", size = "md", icon = null, busy = false, disabled = false, tooltip = "", onClick } = {}) {
  const t = theme();
  const c = buttonColors(variant, t);
  const s = SIZES[size] ?? SIZES.md;
  const off = Boolean(disabled || busy);
  return BaseButton.new(id)
    .h(s.h)
    .px(s.px)
    .flex_none()
    .rounded(s.rounded)
    .flex()
    .items_center()
    .justify_center()
    .gap(s.gap)
    .when(Boolean(c.bg), el => el.bg(c.bg))
    .when(Boolean(c.border), el => el.border_1().border_color(c.border))
    .disabled(off)
    .when(off, el => el.opacity(0.5))
    .when(!off, el =>
      el.cursor_pointer().hover(h => (c.hover ? h.bg(c.hover).text_color(t.foreground) : h.opacity(0.88))),
    )
    .focus(f => f.border_1().border_color(t.accent))
    .when(Boolean(tooltip), el => el.tooltip(String(tooltip)))
    .accessibility_label(String(label || tooltip || id))
    .on_click((event, cx) => {
      if (!off) onClick?.(event, cx);
    })
    .when(busy, el => el.child(Spinner(s.icon, c.fg)))
    .when(!busy && Boolean(icon), el => el.child(Icon(icon, s.icon, c.fg)))
    .when(Boolean(label), el =>
      el.child(div().text_size(s.text).text_color(c.fg).font_medium().whitespace_nowrap().child(String(label))),
    );
}

/** Compact icon-only ghost button for top chrome utilities (refresh, back). */
export function IconButton(id, { icon, size = 13, spin = false, disabled = false, tooltip = "", onClick } = {}) {
  const t = theme();
  const off = Boolean(disabled);
  const glyph = spin ? Icon(icon, size, t.muted).spin(900) : Icon(icon, size, t.muted);
  return BaseButton.new(id)
    .h(26)
    .w(26)
    .flex_none()
    .rounded(6)
    .flex()
    .items_center()
    .justify_center()
    .disabled(off)
    .when(off, el => el.opacity(0.5))
    .when(!off, el => el.cursor_pointer().hover(h => h.bg(t.hover)))
    .focus(f => f.border_1().border_color(t.accent))
    .when(Boolean(tooltip), el => el.tooltip(String(tooltip)))
    .accessibility_label(String(tooltip || id))
    .on_click((event, cx) => {
      if (!off) onClick?.(event, cx);
    })
    .child(glyph);
}

const BADGE_TONES = {
  amber: { key: "amber", light: "1c", dark: "28" },
  accent: { key: "accent", light: "1a", dark: "26" },
};

function toneStyle(tones, tone, t, fallbackBg) {
  const spec = tones[tone];
  if (!spec) return { bg: fallbackBg, fg: t.muted };
  const fg = marks(t)[spec.key];
  const alpha = appearance(t) === "light" ? spec.light : spec.dark;
  return { bg: tint(fg, alpha), fg };
}

/** Compact count badge for tabs and section counters. */
export function CountBadge(count, { tone = "muted" } = {}) {
  const t = theme();
  const { bg, fg } = toneStyle(BADGE_TONES, tone, t, t.surface);
  return div()
    .flex_none()
    .px(5)
    .h(16)
    .rounded(999)
    .bg(bg)
    .flex()
    .items_center()
    .justify_center()
    .child(text(String(count), fg, 10.5).font_medium().whitespace_nowrap());
}

/** A single tab pill for the top navigation bar. */
export function TabItem({ id, label, icon, active = false, dot = false, badge = null, onClick }) {
  const t = theme();
  const fg = active ? t.foreground : t.muted;
  return h_flex()
    .id(`ql-tab-${id}`)
    .h(26)
    .px(8)
    .gap(5)
    .rounded(6)
    .flex_none()
    .items_center()
    .cursor_pointer()
    .border_1()
    .border_color(active ? t.border : t.background)
    .when(active, el => el.bg(t.raised))
    .when(!active, el => el.hover(h => h.bg(t.hover)))
    .on_click(onClick)
    .child(Icon(icon, 13, fg))
    .child(text(label, fg, 12).font_medium().whitespace_nowrap())
    .when(Boolean(dot), el => el.child(div().size(6).rounded(3).flex_none().bg(marks(t).amber)))
    .when(!dot && badge !== null && badge !== undefined, el =>
      el.child(CountBadge(badge?.count, { tone: badge?.tone })),
    );
}

/** Crisp 12px semibold section header with optional dot/icon and muted count. */
export function SectionHeader(label, { count = null, dotColor = null, icon = null, iconColor = null } = {}) {
  const t = theme();
  return h_flex()
    .w_full()
    .items_center()
    .gap(6)
    .px(2)
    .pb(2)
    .when(Boolean(dotColor), el => el.child(div().size(6).rounded(3).flex_none().bg(dotColor)))
    .when(!dotColor && Boolean(icon), el => el.child(Icon(icon, 12.5, iconColor ?? t.muted)))
    .child(text(label, t.muted, 11.5).font_semibold())
    .when(count !== null && count !== undefined, el => el.child(text(String(count), t.dim, 11.5)));
}

/** Calm, desktop-first empty state card with optional primary/secondary actions. */
export function EmptyState({ icon, title, subtitle, actions = [] }) {
  const t = theme();
  return v_flex()
    .w_full()
    .p(18)
    .gap(10)
    .rounded(10)
    .bg(t.surface)
    .border_1()
    .border_color(t.border)
    .when(Boolean(icon), el =>
      el.child(
        div()
          .size(32)
          .rounded(8)
          .bg(t.raised)
          .border_1()
          .border_color(t.border)
          .flex()
          .items_center()
          .justify_center()
          .child(Icon(icon, 15, t.muted)),
      ),
    )
    .child(
      v_flex()
        .gap(4)
        .child(text(title, t.foreground, 14).font_semibold())
        .when(Boolean(subtitle), el => el.child(text(subtitle, t.muted, 12.5))),
    )
    .when(actions.length > 0, el => el.child(h_flex().pt(2).gap(8).flex_wrap().children(actions)));
}

export function TextArea(state, height = 60) {
  const t = theme();
  return Textarea.new(state)
    .w_full()
    .min_w(0)
    .h(height)
    .px(10)
    .py(8)
    .rounded(6)
    .border_1()
    .border_color(t.input)
    .bg(t.background)
    .text_color(t.foreground)
    .text_size(13)
    .focus(el => el.border_color(t.accent));
}
