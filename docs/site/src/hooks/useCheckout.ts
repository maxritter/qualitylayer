import { useEffect, useState } from "react";
import { openCheckout, type CheckoutPlan } from "@/lib/checkout";

/** One checkout at a time: which plan is opening, and why the last one did not. */
export function useCheckout() {
  const [opening, setOpening] = useState<CheckoutPlan | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    // Back from Polar can restore this page as it was left, with its button still busy.
    const restored = (event: PageTransitionEvent) => { if (event.persisted) setOpening(null); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  const buy = async (plan: CheckoutPlan, seats?: number) => {
    setOpening(plan);
    setError("");
    try {
      await openCheckout(plan, seats);
    } catch (err) {
      setOpening(null);
      setError(err instanceof Error ? err.message : "The checkout did not open. Please try again.");
    }
  };
  return { opening, error, buy };
}
