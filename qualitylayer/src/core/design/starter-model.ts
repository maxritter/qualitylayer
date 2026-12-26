// The model a new design starts from: the core catalog, a framed Home screen and one draft flow.

import { coreCatalogMap } from "./catalog.ts"
import type { DesignModel } from "./schema.ts"

const MASTER_ID = "scr_master"
const HOME_ID = "scr_home"

export function starterModel(title: string): DesignModel {
  return {
    tokens: {
      font: { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, "2xl": 24 },
      radius: 8,
      spacing: 4,
    },
    fixtures: {},
    components: coreCatalogMap(),
    screens: {
      [MASTER_ID]: {
        id: MASTER_ID,
        name: `${title} frame`,
        master: true,
        root: {
          id: "ins_master_root",
          kind: "stack",
          gap: 16,
          children: [
            { id: "ins_header", componentId: "cmp_app_header", props: { title } },
            { id: "ins_area", componentId: "cmp_area", props: { name: "content" } },
          ],
        },
      },
      [HOME_ID]: {
        id: HOME_ID,
        name: "Home",
        masterId: MASTER_ID,
        root: {
          id: "ins_home_root",
          kind: "stack",
          gap: 16,
          children: [
            { id: "ins_h1", componentId: "cmp_text", props: { text: title, size: "xl" } },
            {
              id: "ins_cta",
              componentId: "cmp_button",
              props: { label: "Get started", variant: "default" },
            },
          ],
        },
      },
    },
    flows: {
      flw_main: {
        id: "flw_main",
        name: "Main flow",
        type: "master",
        status: "draft",
        steps: [{ id: "stp_1", screenId: HOME_ID }],
      },
    },
  }
}
