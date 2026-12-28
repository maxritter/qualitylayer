// Settings › Sharing: every link this computer made, and the optional ShipStatic key that can delete
// them and choose how long they work.

import { LinkList } from "./LinkList.tsx"
import { ShipKeyGroup } from "./ShipKeyGroup.tsx"
import { useLinks } from "./use-links.ts"
import { useShipKey } from "./use-ship-key.ts"
import "./sharing.css"

export function SharingTab() {
  const shipKey = useShipKey()
  const links = useLinks(shipKey.key)
  const { here } = links
  const hasKey = here.status === "ready" && here.key
  const known = [...(here.status === "ready" ? here.links : []), ...links.far.links]
  const endless = known.filter(({ deletable, ends }) => deletable && ends === null).length
  return (
    <div className="q-sgs" data-testid="sharing-settings">
      <LinkList hasKey={hasKey} links={links} />
      <ShipKeyGroup shipKey={shipKey} endless={endless} />
    </div>
  )
}
