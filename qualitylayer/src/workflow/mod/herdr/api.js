// Talks to QualityLayer's App server on this computer with the App's own key, as the App does: the
// panel's answers and approvals are the person's, and they wake the agent like an App click.
import { exec, readTextFile } from "herdr";
import { artifactOpenArgs, artifactRoute } from "./model.js";

const HOME = "{{QUALITYLAYER_HOME}}";
export const QUALITYLAYER = `${HOME}/bin/qualitylayer`;

async function lock() {
  const text = await readTextFile(`${HOME}/cockpit.lock`);
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text);
    return typeof parsed.port === "number" && typeof parsed.token === "string" ? parsed : null;
  } catch {
    return null;
  }
}

// Herdr runs programs with the person's own environment; this home is named so a QualityLayer that
// lives elsewhere (`QUALITYLAYER_HOME`) is the one asked.
const ql = (args, options) => exec("/usr/bin/env", [`QUALITYLAYER_HOME=${HOME}`, QUALITYLAYER, ...args], options);

/** Starts the App's server when it does not run (no window opens). */
export async function ensureServer() {
  await ql(["app", "ensure"], { timeout: 60_000 }).catch(() => null);
}

/** One call to the App server; `{ ok: false, offline: true }` while it does not run. */
export async function call(method, path, body) {
  const found = await lock();
  if (found === null) return { ok: false, offline: true, message: "QualityLayer's App server is not running." };
  try {
    const response = await fetch(`http://127.0.0.1:${found.port}${path}`, {
      method,
      headers: {
        "x-qualitylayer-token": found.token,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data?.ok !== false) return { ok: true, data };
    return { ok: false, message: data?.error?.message ?? data?.message ?? `The App server answered ${response.status}.` };
  } catch {
    return { ok: false, offline: true, message: "QualityLayer's App server is not running." };
  }
}

const query = params => {
  const pairs = Object.entries(params).filter(([, value]) => value);
  return pairs.length === 0 ? "" : `?${pairs.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
};
const folderQuery = folder => query({ folder });

/** The focused folder's task, or the list. */
export const view = folder => call("GET", `/api/herdr/view${query({ folder })}`);
/** A task the person opened (pinned); `folder` keeps the list's project and terminal mark. */
export const taskView = id => call("GET", `/api/herdr/view${query({ task: id })}`);
/** All workflows, even when the focused folder has a task. */
export const list = folder => call("GET", `/api/herdr/view${query({ folder, list: "1" })}`);
export const artifacts = folder => call("GET", `/api/herdr/artifacts${folderQuery(folder)}`);

const task = id => `/api/tasks/${encodeURIComponent(id)}`;
export const answer = (id, body) => call("POST", `${task(id)}/interaction/turn/answer`, body);
export const decide = (id, body) => call("POST", `${task(id)}/gate`, body);
export const buildHere = (id, body) => call("POST", `${task(id)}/build-here`, body);

/** Opens a place of the App, such as a task's stage, in the App's window. */
export const openRoute = route => ql(["app", route]).catch(() => null);

/** Opens a task in the App's window. */
export const openInApp = id => openRoute(`task/${id}`);

/** Opens the App's home window. */
export const openAppHome = () => ql(["app"]).catch(() => null);

/** Opens a specific artifact page directly in the QualityLayer App. */
export function openArtifactInApp(item, page) {
  const route = artifactRoute(item, page?.file);
  return ql(route ? ["app", route] : ["app"]).catch(() => null);
}

/**
 * Opens an artifact page in the browser via `qualitylayer artifact open ... --browser` when in its
 * project directory, falling back to `qualitylayer app pair <route>` for artifacts from other repos.
 */
export async function openArtifactInBrowser(item, page, projectRoot) {
  if (projectRoot) {
    const result = await ql(artifactOpenArgs(item, page), { cwd: projectRoot }).catch(() => null);
    if (result?.code === 0) return result;
  }
  const route = artifactRoute(item, page?.file);
  return ql(route ? ["app", "pair", route] : ["app", "pair"]).catch(() => null);
}
