export const CAPTURE_SCENES = [
  "plan", "hero", "implement", "verify", "verify-checking", "pull-request", "artifact",
  "home", "board", "setup", "memory", "artifacts", "artifacts-open", "chat",
  "new-task", "automations", "code-health", "question", "verify-review", "factories",
];

/** Pictures only the docs show: captured at desktop width and always copied into the docs' images. */
export const DOCS_SCENES = ["new-task", "automations", "code-health", "question", "verify-review"];
export const DESKTOP_ONLY_SCENES = ["hero", "chat", "verify-checking", "factories", ...DOCS_SCENES];
export const DOCS_ALIASES = { "setup-light.webp": "settings-light.webp", "setup-dark.webp": "settings-dark.webp" };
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

export const sceneFiles = scene => [...captureFiles(scene), ...(scene === "plan" ? HERO_FILES : [])];
