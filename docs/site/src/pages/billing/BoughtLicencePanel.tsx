import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CopyIcon, RefreshCwIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCheckout } from "@/hooks/useCheckout";
import { formatPrice, INDIVIDUAL } from "@/lib/pricing";
import { type BoughtLicence, updatesDay } from "./bought-licence";

interface Props {
  licence: BoughtLicence;
  busy: boolean;
  /** The person came here to add a year: the button takes the focus. */
  adding: boolean;
  onCopyKey: (key: string) => void;
  onShowComputers: () => void;
}

/** What someone who bought once sees first: until when updates come, and the key. */
export function BoughtLicencePanel({ licence, busy, adding, onCopyKey, onShowComputers }: Props) {
  const { opening, error, buy } = useCheckout();
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (adding) add.current?.focus(); }, [adding]);
  const [now] = useState(() => Date.now());
  const until = updatesDay(licence.updates.until);
  const running = Date.parse(licence.updates.until) >= now;
  const used = licence.limit === null ? String(licence.machines.length) : `${licence.machines.length} of ${licence.limit}`;
  return (
    <div className="bl-grid">
      <section className="bl-panel" aria-labelledby={`bought-${licence.id}`}>
        <div className="bl-plan-head">
          <h2 id={`bought-${licence.id}`}>Individual licence</h2>
          <Badge variant="outline" className="bl-status bl-asis">Bought once</Badge>
        </div>
        <p className="bl-price bl-until"><small>{running ? "Updates until" : "Updates ended on"}</small>{until}</p>
        <p className="bl-hint">
          {running
            ? "Every version released until then is yours to keep using. Another year starts when this one ends."
            : "Every version released until then keeps working. Another year starts on the day you buy it."}
        </p>
        <div className="bl-actions">
          <Button ref={add} disabled={busy || opening !== null} onClick={() => void buy("updates")}>
            <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
            {opening ? "Opening the checkout…" : `Add a year of updates for ${formatPrice(INDIVIDUAL.updates)}`}
          </Button>
        </div>
        <p className="bl-hint">It costs the same number in US dollars. Tax is included or added at checkout, depending on your country.</p>
        {error && <p className="bl-dialog-error" role="alert">{error}</p>}
      </section>
      <section className="bl-panel" aria-labelledby={`key-${licence.id}`}>
        <h2 id={`key-${licence.id}`}>Licence key</h2>
        <p className="bl-hint">Paste it in the App to activate a computer. {used} computers in use.</p>
        <div className="bl-actions">
          <Button variant="outline" onClick={() => onCopyKey(licence.key)}><CopyIcon data-icon="inline-start" aria-hidden="true" />Copy licence key</Button>
          <Button variant="ghost" onClick={onShowComputers}>Manage computers</Button>
        </div>
        <p className="bl-hint"><Link to="/download">Download the App</Link></p>
      </section>
    </div>
  );
}
