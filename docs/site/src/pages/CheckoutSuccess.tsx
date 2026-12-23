import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Page from "@/components/Page";
import SEO from "@/components/SEO";
import { Button } from "@/components/ui/button";
import { billingRequest } from "@/lib/billing";
import type { CheckoutPlan } from "@/lib/checkout";
import "@/styles/billing.css";

type OutcomeKind = "paid" | "failed" | "unknown" | "pending";
type PaymentStatus = { status: string; plan?: CheckoutPlan };
type Copy = { heading: string; message: string };

const WAITING: Record<Exclude<OutcomeKind, "paid">, Copy> = {
  failed: {
    heading: "Payment was not completed",
    message: "Return to pricing to try again, or contact support if you need help.",
  },
  unknown: {
    heading: "Check your purchase",
    message: "We couldn't check the payment. Check again or open your billing account.",
  },
  pending: {
    heading: "Confirming your purchase",
    message: "Polar is still confirming the payment. You can check again in a moment.",
  },
};

const BY_EMAIL = "Polar emails your licence key. You can also find it in your billing account.";

/** What to do next depends on what was bought; an older answer names no plan. */
function paidCopy(plan: CheckoutPlan | undefined): Copy & { detail: string } {
  if (plan === "updates") return { heading: "Another year of updates", message: "Your licence key stays the same.", detail: "QualityLayer picks up the new date the next time it checks your licence." };
  if (plan === "team-monthly" || plan === "team-yearly") return { heading: "Your seats are ready", message: "Assign them by email under Seats in your billing account.", detail: "Each person gets their own licence key." };
  return { heading: "Your licence is ready", message: "Activate QualityLayer with your licence key.", detail: BY_EMAIL };
}

function classifyStatus(status: string): OutcomeKind {
  if (status === "succeeded") return "paid";
  if (status === "failed" || status === "expired") return "failed";
  if (status === "unknown") return "unknown";
  return "pending";
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Payment status is unavailable.";
}

function CheckoutActions({ outcome, busy, onCheck }: { outcome: OutcomeKind; busy: boolean; onCheck: () => void }) {
  if (outcome === "paid") {
    return (
      <>
        <Button asChild><Link to="/download">Download the App</Link></Button>
        <Button asChild variant="outline"><Link to="/billing">Open your billing account</Link></Button>
      </>
    );
  }
  if (outcome === "failed") {
    return <Button asChild><Link to="/pricing">Return to pricing</Link></Button>;
  }
  return (
    <>
      <Button disabled={busy} onClick={onCheck}>{busy ? "Checking…" : "Check payment status"}</Button>
      <Link to="/billing">Open your billing account</Link>
    </>
  );
}

export default function CheckoutSuccess() {
  const [params] = useSearchParams();
  const id = params.get("checkout_id");
  const [{ status, plan }, setPayment] = useState<PaymentStatus>({ status: "checking" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);

  async function check() {
    setBusy(true);
    setError("");
    try {
      setPayment(await billingRequest<PaymentStatus>("checkout-status", { checkoutId: id }));
    } catch (err) {
      setPayment({ status: "unknown" });
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    billingRequest<PaymentStatus>("checkout-status", { checkoutId: id })
      .then((value) => { if (active) setPayment(value); })
      .catch((err) => { if (active) { setPayment({ status: "unknown" }); setError(errorText(err)); } })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [id]);

  const outcome = classifyStatus(status);
  const paid = outcome === "paid" ? paidCopy(plan) : null;
  const { heading, message } = paid ?? WAITING[outcome as keyof typeof WAITING];
  return (
    <>
      <SEO />
      <Page>
        <div className="bl-wrap">
          <section className="bl-confirmation">
            <h1>{heading}</h1>
            <p>{message}</p>
            {error && <p role="alert">{error}</p>}
            {paid && <p>{paid.detail}</p>}
            <div className="bl-actions">
              <CheckoutActions outcome={outcome} busy={busy} onCheck={() => void check()} />
            </div>
          </section>
        </div>
      </Page>
    </>
  );
}
