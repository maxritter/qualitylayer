import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import { isUnlocked } from "../../qualitylayer/scripts/unlocked.ts";
import viteConfig from "./vite.config.ts";

// The backend's folders are encrypted in the public repository; a copy without the key tests the website.
const PRIVATE = ["api/**", "scripts/**", "workers/**"];

export default defineConfig((env) =>
  mergeConfig(viteConfig(env), {
    test: { exclude: [...configDefaults.exclude, ...(isUnlocked() ? [] : PRIVATE)] },
  }),
);
