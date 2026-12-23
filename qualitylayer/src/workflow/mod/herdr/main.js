// The QualityLayer panel for Herdr Desktop: active Workflow, Tasks Board, and per-project
// Artifacts. It draws the App server's views and sends the person's moves through the App's own
// routes; see api.js.
import { View } from "gpui-kit";
import { TextareaState } from "gpui-base";
import { checking, focused, props, setShared, shared, theme, watchFolder } from "herdr";
import * as api from "./api.js";
import { artifactsTab, frame, renderOffline, renderToggle, workflowsTab } from "./chrome.js";
import { followedFolder, initialTab } from "./model.js";

function readLiveProps() {
  try {
    return typeof props === "function" ? props() : null;
  } catch {
    return null;
  }
}

export default class QualityLayerPanel extends View {
  init(initProps, cx) {
    const live = readLiveProps();
    this.part = initProps?.part ?? live?.part ?? "panel";
    this.placement = initProps?.placement ?? live?.placement ?? "topbar";
    this.docked = Boolean(initProps?.docked ?? live?.docked);
    if (this.part === "toggle") return;
    this.tab = initialTab(initProps, live);
    this.view = null;
    this.artifactsData = null;
    this.folder = checking() ? null : followedFolder(focused(), null);
    // Follow (the default) shows the focused terminal's workflow; opening a row pins that workflow.
    this.opened = null;
    this.listing = false;
    this.offline = false;
    this.error = null;
    this.busy = null;
    this.refreshing = false;
    this.saved = false;
    this.open = null;
    this.feedback = false;
    this.browsed = {};
    this.expanded = {};
    this.stageOpen = {};
    this.showOthers = false;
    this.expandedArtifact = null;
    this.viewSeq = 0;
    this.own = TextareaState.new({ placeholder: "Or write your own answer…", rows: 2 });
    this.remark = TextareaState.new({ placeholder: "What should change?", rows: 2 });
    if (checking()) return;
    cx.spawn(acx => this.loadAll(acx));
    // Following the focused terminal costs a read of Herdr's own state; the server is asked only when
    // the folder changes, when the task's records change, and once every 15 s.
    this.timer = cx.timer.every(1500, tcx => this.checkFocus(tcx));
    this.rows = cx.timer.every(15_000, tcx => void this.pollActive(tcx));
  }

  checkFocus(cx) {
    const folder = followedFolder(focused(), this.folder);
    if (folder === this.folder) return;
    this.folder = folder;
    void (this.opened === null ? this.loadAll(cx) : this.loadArtifacts(cx));
  }

  applyView(data, cx) {
    const before = this.view?.task?.id ?? null;
    const asked = this.view?.question?.id ?? null;
    this.view = data;
    if (data?.task?.id && data.task.id !== before) {
      this.feedback = false;
      this.saved = false;
    }
    if ((data?.question?.id ?? null) !== asked) this.open = null;
    this.error = null;
    this.publishAttention();
    this.follow(cx);
  }

  publishAttention() {
    if (checking()) return;
    const count = Number(this.view?.counts?.needs ?? 0);
    if (shared("ql.needsYou") !== count) setShared("ql.needsYou", count);
  }

  requestView() {
    if (this.opened) return api.taskView(this.opened);
    return this.listing ? api.list(this.folder) : api.view(this.folder);
  }

  async loadView(cx) {
    const seq = ++this.viewSeq;
    const read = await this.requestView();
    if (seq !== this.viewSeq) return;
    this.offline = read.offline === true;
    if (read.ok) {
      if (read.data?.rev === undefined || read.data.rev !== this.view?.rev) this.applyView(read.data, cx);
    } else if (!this.offline) this.error = read.message;
    cx.notify();
  }

  async loadArtifacts(cx) {
    const read = await api.artifacts(this.folder);
    if (!read.ok) return;
    this.artifactsData = read.data;
    cx.notify();
  }

  async loadAll(cx) {
    await Promise.all([this.loadView(cx), this.loadArtifacts(cx)]);
  }

  async pollActive(cx) {
    await this.loadView(cx);
    if (!this.offline && this.tab === "artifacts") await this.loadArtifacts(cx);
  }

  async refreshAll(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.notify();
    await this.loadAll(cx);
    this.refreshing = false;
    cx.notify();
  }

  switchTab(tab, cx) {
    if (this.tab === tab) return;
    this.tab = tab;
    cx.notify();
    if (!this.offline && tab === "artifacts") void this.loadArtifacts(cx);
  }

  /** Back: always the list of all workflows; it never jumps by itself. */
  showList(cx) {
    this.opened = null;
    this.listing = true;
    this.tab = "workflows";
    cx.notify();
    void this.loadView(cx);
  }

  /** A workflow the person picked: pinned, so the terminal's changes leave it alone. */
  openTask(id, cx) {
    this.opened = id;
    this.listing = false;
    this.tab = "workflows";
    cx.notify();
    void this.loadView(cx);
  }

  /** The terminal switch: pin the shown workflow, or follow the focused terminal again. */
  toggleMode(id, cx) {
    if (this.opened === null) this.opened = id;
    else {
      this.opened = null;
      this.listing = false;
    }
    cx.notify();
    void this.loadView(cx);
  }

  /** The rail: read another stage while this one runs. */
  browse(id, stage, cx) {
    this.browsed[id] = stage;
    cx.notify();
  }

  /** Watches the shown task's records; secondary tabs refresh on focus change and 15 s ticks. */
  follow(cx) {
    const watched = this.view?.kind === "task" ? this.view.task.watch : null;
    if (this.watching === watched) return;
    this.watch?.cancel();
    this.watching = watched;
    if (!watched) return;
    cx.spawn(async wcx => {
      while (this.watching === watched) {
        this.watch = watchFolder(watched);
        const changed = await this.watch;
        if (this.watching !== watched || changed.length === 0) return;
        await this.loadView(wcx);
      }
    });
  }

  /** Runs one of the person's moves; the view is read again after it. */
  async move(cx, name, run) {
    if (this.busy) return;
    this.busy = name;
    this.error = null;
    cx.notify();
    const result = await run();
    this.busy = null;
    if (result?.ok === false) this.error = result.message;
    else {
      this.saved = true;
      this.feedback = false;
    }
    await this.loadView(cx);
  }

  render(_cx) {
    const t = theme();
    if (this.part === "toggle") return renderToggle(this, t);
    if (this.offline) return renderOffline(this, t);
    const tabs = { artifacts: () => artifactsTab(this, t), workflows: () => workflowsTab(this, t) };
    const { header, body, footer } = (tabs[this.tab] ?? tabs.workflows)();
    return frame(this, t, header, body, footer);
  }

  close() {
    this.timer?.cancel?.();
    this.rows?.cancel?.();
    this.watching = null;
    this.watch?.cancel();
  }
}
