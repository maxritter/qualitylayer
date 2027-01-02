/** A factory as code, two lines typed into it, and the first task on it: how the walkthrough opens. */
const FACTORY_SCENES = ["factory", "factory-lines", "factory-typed", "factory-saved", "factory-task"];
export const CAPTURE_SCENES = [
  ...FACTORY_SCENES,
  "plan", "hero", "plan-screen", "implement", "implement-code", "verify", "verify-screen", "approved",
  "verify-checking", "pull-request", "artifact",
  "home", "board", "setup", "memory", "artifacts", "artifacts-open", "chat",
  "new-task", "automations", "code-health", "second-opinion", "question", "verify-review", "factories", "factory-triggers",
];

/** Pictures only the docs show: captured at desktop width and always copied into the docs' images. */
export const DOCS_SCENES = ["new-task", "automations", "code-health", "question", "verify-review", "factory-triggers"];
/** Moments between the step pictures that only the walkthrough plays (src/lib/showcase.ts). */
export const WALKTHROUGH_SCENES = [...FACTORY_SCENES, "plan-screen", "implement-code", "verify-screen", "approved"];
export const DESKTOP_ONLY_SCENES = ["hero", "chat", "verify-checking", "factories", "artifacts", "artifacts-open", "pull-request", ...WALKTHROUGH_SCENES, ...DOCS_SCENES];
export const DOCS_ALIASES = { "setup-light.webp": "settings-light.webp", "setup-dark.webp": "settings-dark.webp" };
/** The phone hero: the question card alone, taken with the `question` scene. */
export const HERO_FILES = ["your-turn-light.webp", "your-turn-dark.webp"];
export const DESKTOP_HERO_FILES = ["plan-desktop-light.webp", "plan-desktop-dark.webp"];
export const DESKTOP_HERO_VIEWPORT = { width: 1280, height: 900 };

export function captureFiles(scene) {
  if (scene === "hero") return [...DESKTOP_HERO_FILES];
  return ["light", "dark"].flatMap(theme => [
    `${scene}-${theme}.webp`,
    ...(DESKTOP_ONLY_SCENES.includes(scene) ? [] : [`${scene}-phone-${theme}.webp`]),
  ]);
}

export const sceneFiles = scene => [...captureFiles(scene), ...(scene === "question" ? HERO_FILES : [])];
