// Pure view, badge, and routing helpers for the Board and Artifacts tabs.

/** Extracts the task slug from a `<repoId>~<slug>` id (or returns the bare slug). */
export function taskSlug(taskId) {
  if (typeof taskId !== "string" || taskId === "") return null;
  const tilde = taskId.indexOf("~");
  return tilde === -1 ? taskId : taskId.slice(tilde + 1) || null;
}

/** Stable identifier for expanding or tracking page selection on an artifact item. */
export function artifactKey(item) {
  return `${item?.kind ?? ""}:${item?.projectId ?? ""}:${item?.taskId ?? ""}:${item?.name ?? ""}:${item?.file ?? ""}`;
}

/** Canonical App route for an artifact item and optional page file. */
export function artifactRoute(item, pageFile) {
  const file = pageFile || item?.file;
  if (!file) return null;
  if (item?.taskId) return `task/${encodeURIComponent(item.taskId)}/${encodeURIComponent(file)}`;
  if (item?.projectId) return `artifact/${encodeURIComponent(item.projectId)}/${encodeURIComponent(file)}`;
  return null;
}

/** CLI arguments for `qualitylayer artifact open ... --browser`. */
export function artifactOpenArgs(item, page) {
  const args = ["artifact", "open", item.name];
  const slug = taskSlug(item.taskId);
  if (slug) args.push("--task", slug);
  else args.push("--project");
  if (Array.isArray(item.pages) && item.pages.length > 1 && page?.id) {
    args.push("--page", page.id);
  }
  args.push("--browser");
  return args;
}

/**
 * The Artifacts tab's rows: the focused project's drafts and lasting artifacts, and the other
 * projects' (`others`, newest first) behind one closing row. With no focused project, everything is
 * "current".
 */
export function splitArtifacts(data) {
  if (!data) return { drafts: [], lasting: [], others: [] };
  const all = Array.isArray(data.all) ? data.all : [];
  if (!data.project) {
    return {
      drafts: all.filter(item => item.kind === "draft"),
      lasting: all.filter(item => item.kind !== "draft"),
      others: [],
    };
  }
  return {
    drafts: Array.isArray(data.current?.drafts) ? data.current.drafts : [],
    lasting: Array.isArray(data.current?.lasting) ? data.current.lasting : [],
    others: all.filter(item => item.projectId !== data.project.id),
  };
}

/** The Workflows tab's badge: amber, and only while something waits for the person. */
export function workflowsBadge(counts) {
  const needs = Number(counts?.needs) || 0;
  return needs > 0 ? { count: needs, tone: "amber" } : null;
}

const STEP_INDEX = { plan: 0, implement: 1, verify: 2, shipped: 3 };

/** One of the three discs of a workflow row: done, working (agents), you (needs the person), stopped, or next. */
export function stepStatus(now, index) {
  const current = STEP_INDEX[now?.step] ?? 0;
  if (index < current) return "done";
  if (index > current) return "next";
  if (now?.who === "you") return "you";
  return now?.who === "stopped" ? "stopped" : "working";
}

/** The stage whose body shows: the one the person browsed, else the one the task stands at. */
export function shownStage(stages, browsed) {
  const list = Array.isArray(stages) ? stages : [];
  return list.find(s => s.id === browsed) ?? list.find(s => s.current) ?? list[0] ?? null;
}

const LABELS_FIT = 3;
/** The rail's names: up to three stages carry theirs, of more only the shown one (the others by icon). */
export function railLabels(stages, shown) {
  return stages.map(s => (stages.length <= LABELS_FIT || s.id === shown?.id ? s.label : ""));
}

/** The button that opens the stage in the App: a drawn page by that name. */
export function openWords(stage) {
  return stage.drawn ? "Open the page" : "Open in the App";
}

/** The App's Code side, as its switch names it. */
export function codeWords(files) {
  return `Code · ${files === 1 ? "1 file" : `${files} files`}`;
}

/** Focused project's rows first; each group keeps the server's order. */
export function projectFirst(rows, projectName) {
  const list = Array.isArray(rows) ? rows : [];
  if (!projectName) return list;
  const mine = row => String(row?.project ?? "").toLowerCase() === projectName.toLowerCase();
  return [...list.filter(mine), ...list.filter(row => !mine(row))];
}

/** Resolves the project root to pass when opening an artifact in the browser. */
export function artifactBrowserRoot(artifactsData, item, fallbackFolder) {
  const project = artifactsData?.project;
  if (!project?.id || item.projectId !== project.id) return null;
  return project.root || fallbackFolder;
}

/** Focused project's display name from whichever live payload resolved it. */
export function projectLabel(view, artifactsData) {
  return (
    artifactsData?.project?.name ??
    view?.project?.name ??
    (view?.kind === "task" ? view.task?.project : null) ??
    null
  );
}
