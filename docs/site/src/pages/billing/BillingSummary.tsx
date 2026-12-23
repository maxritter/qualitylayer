import { Link } from "react-router-dom";
import { LogOutIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { BoughtLicencePanel } from "./BoughtLicencePanel";
import { boughtLicences } from "./bought-licence";
import { billingDate, money, type BillingAccount, type Subscription } from "@/lib/billing";
import {
  canSwitchPeriod,
  cancelStart,
  formatSeatSuffix,
  pauseButtonLabel,
  pauseModalAction,
  subscriptionDateLabel,
  subscriptionStatus,
  type BillingAction,
} from "./billing-actions";

interface SubscriptionPanelProps {
  subscription: Subscription | undefined;
  /** The account has invoices: something was bought once, and nothing of it runs now. */
  paidBefore: boolean;
  busy: boolean;
  onShow: (action: BillingAction) => void;
  onQuotePeriod: (productId: string) => void;
}

function SubscriptionPanel({ subscription, paidBefore, busy, onShow, onQuotePeriod }: SubscriptionPanelProps) {
  if (!subscription) {
    return (
      <section id="subscription" className="bl-panel">
        <h2>{paidBefore ? "No active licence" : "Nothing bought yet"}</h2>
        <p className="bl-empty">This email address has no {paidBefore ? "active licence or" : "licence and no"} subscription. If you used another one at checkout, sign out and sign in with that.</p>
        <Link to="/pricing">See pricing</Link>
      </section>
    );
  }

  const status = subscriptionStatus(subscription);
  const toggleRenewal = subscription.canceled
    ? { kind: "uncancel", title: "Keep subscription?", copy: "Your subscription continues at its existing price.", label: "Keep subscription", subscription }
    : cancelStart(subscription);

  return (
    <section id="subscription" className="bl-panel">
      <h2>Subscription</h2>
      <div className="bl-plan-head">
        <h3>{subscription.name}</h3>
        <Badge variant="outline" className="bl-status">{status}</Badge>
      </div>
      <p className="bl-price">
        {money(subscription.amount, subscription.currency)}{" "}
        <small>per {subscription.interval}{formatSeatSuffix(subscription.seats)}</small>
      </p>
      <dl className="bl-details">
        <div>
          <dt>{subscriptionDateLabel(subscription)}</dt>
          <dd>{billingDate(subscription.periodEnd)}</dd>
        </div>
        <div>
          <dt>Billing</dt>
          <dd>{subscription.interval === "year" ? "Yearly" : "Monthly"}</dd>
        </div>
      </dl>
      {subscription.legacy && (
        <p className="bl-hint">Your Pilot Shell subscription keeps its current price. Contact support to change products.</p>
      )}
      {subscription.status === "past_due" && (
        <p className="bl-hint">A renewal payment failed. Update your payment method to restore payment.</p>
      )}
      {subscription.pending && (
        <div className="bl-notice">
          <p>{subscription.pending.name}{subscription.pending.seats ? ` · ${subscription.pending.seats} seats` : ""} takes effect on {billingDate(subscription.pending.at)}.</p>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => onShow({
              kind: "clear-change",
              title: "Keep your current subscription?",
              copy: "The scheduled change will be removed. Your existing plan and price continue.",
              label: "Keep current plan",
              subscription,
            })}
          >
            Remove scheduled change
          </Button>
        </div>
      )}
      <div className="bl-actions">
        {canSwitchPeriod(subscription) && subscription.options.map((option) => (
          <Button key={option.productId} variant="outline" disabled={busy} onClick={() => onQuotePeriod(option.productId)}>
            Switch to {option.interval === "year" ? "yearly" : "monthly"} billing
          </Button>
        ))}
        {!subscription.canceled && subscription.status !== "past_due" && (
          <Button variant="ghost" disabled={busy} onClick={() => onShow(pauseModalAction(subscription))}>
            {pauseButtonLabel(subscription)}
          </Button>
        )}
      </div>
      <div className="bl-bottom">
        <span>Manage renewal</span>
        <Button variant="ghost" disabled={busy} onClick={() => onShow(toggleRenewal)}>
          {subscription.canceled ? "Keep subscription" : "Cancel subscription"}
        </Button>
      </div>
    </section>
  );
}

interface BillingSummaryProps {
  account: BillingAccount;
  subscription: Subscription | undefined;
  busy: boolean;
  adding: boolean;
  onCopyKey: (key: string) => void;
  onShowComputers: () => void;
  onSignOut: () => void;
  onSelectSubscription: (id: string) => void;
  onShow: (action: BillingAction) => void;
  onQuotePeriod: (productId: string) => void;
  onUpdatePayment: () => void;
}

export function BillingSummary(props: BillingSummaryProps) {
  const { account, subscription, busy, adding, onSignOut, onSelectSubscription, onShow, onQuotePeriod, onUpdatePayment } = props;
  const bought = boughtLicences(account);
  return (
    <>
      <div className="bl-intro">
        <div>
          <h1>Billing</h1>
          <p>Your licence, payments and invoices.</p>
        </div>
        <div className="bl-account">
          <div className="bl-identity">
            <small>Signed in as</small>
            <span>{account.email}</span>
          </div>
          <Button variant="outline" disabled={busy} onClick={onSignOut}>
            <LogOutIcon data-icon="inline-start" aria-hidden="true" />Sign out
          </Button>
        </div>
      </div>
      {adding && !bought.length && (
        <div className="bl-notice" role="status">This account has no licence that was bought once, so there is no year to add. A subscription already includes updates.</div>
      )}
      {bought.map((licence, i) => (
        <BoughtLicencePanel key={licence.id} licence={licence} busy={busy} adding={adding && i === 0} onCopyKey={props.onCopyKey} onShowComputers={props.onShowComputers} />
      ))}
      {account.subscriptions.length > 1 && (
        <Field className="bl-field bl-picker">
          <FieldLabel htmlFor="subscription-choice">Subscription</FieldLabel>
          <Select value={subscription?.id} onValueChange={onSelectSubscription}>
            <SelectTrigger id="subscription-choice"><SelectValue /></SelectTrigger>
            <SelectContent position="popper">
              <SelectGroup>
                {account.subscriptions.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}{formatSeatSuffix(item.seats)} · {item.interval === "year" ? "Yearly" : "Monthly"}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      )}
      {(subscription || !bought.length) && <div className="bl-grid">
        <SubscriptionPanel subscription={subscription} paidBefore={account.invoices.length > 0} busy={busy} onShow={onShow} onQuotePeriod={onQuotePeriod} />
        {subscription && <section id="payment" className="bl-panel">
          <h2>Payment method</h2>
          {account.paymentMethods.length ? (
            <ul className="bl-methods">
              {account.paymentMethods.map((method) => (
                <li key={method.id}>{method.label}{method.isDefault && <span className="bl-status">Default</span>}</li>
              ))}
            </ul>
          ) : (
            <p className="bl-empty">No payment method saved.</p>
          )}
          <p className="bl-hint">Add a card securely. It becomes the default for future payments.</p>
          <Button variant="outline" disabled={busy} onClick={onUpdatePayment}>Update payment method</Button>
        </section>}
      </div>}
    </>
  );
}
