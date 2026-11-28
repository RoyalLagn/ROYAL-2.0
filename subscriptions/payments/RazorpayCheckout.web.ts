import type { RazorpayCheckoutOptions, RazorpayCheckoutResult } from "@/subscriptions/payments/types";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void; on: (event: string, handler: (response: any) => void) => void };
  }
}

let checkoutLoading: Promise<void> | null = null;
const CHECKOUT_LOAD_TIMEOUT_MS = 15000;

async function loadCheckout() {
  if (window.Razorpay) return;
  if (checkoutLoading) return checkoutLoading;
  checkoutLoading = new Promise<void>((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>('script[data-royallagn-razorpay="true"]');
    if (script?.dataset.loadState === "failed" || script?.dataset.loadState === "loaded") {
      script.remove();
      script = null;
    }
    const isNew = !script;
    const target = script || document.createElement("script");
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      target.removeEventListener("load", onLoad);
      target.removeEventListener("error", onError);
      target.dataset.loadState = error ? "failed" : "loaded";
      if (error) { target.remove(); reject(error); }
      else resolve();
    };
    const onLoad = () => finish(window.Razorpay ? undefined : new Error("Razorpay Checkout is unavailable. Please try again."));
    const onError = () => finish(new Error("Razorpay Checkout could not load. Check your connection and try again."));
    const timeout = setTimeout(() => finish(new Error("Razorpay Checkout timed out. Check your connection and retry the same booking.")), CHECKOUT_LOAD_TIMEOUT_MS);
    target.addEventListener("load", onLoad);
    target.addEventListener("error", onError);
    if (isNew) {
      target.src = "https://checkout.razorpay.com/v1/checkout.js";
      target.async = true;
      target.dataset.royallagnRazorpay = "true";
      document.head.appendChild(target);
    }
  }).finally(() => { checkoutLoading = null; });
  return checkoutLoading;
}

export async function openRazorpayCheckout(options: RazorpayCheckoutOptions): Promise<RazorpayCheckoutResult> {
  if (!options.orderId || !options.keyId || !options.amount || !options.currency) {
    throw new Error("Razorpay order details are incomplete");
  }
  await loadCheckout();
  return await new Promise<RazorpayCheckoutResult>((resolve, reject) => {
    let isResolved = false;
    let lastFailureMessage: string | null = null;
    const checkout = new window.Razorpay!({
      key: options.keyId,
      order_id: options.orderId,
      amount: options.amount,
      currency: options.currency,
      name: "RoyalLagn",
      description: options.planName,
      prefill: { name: options.vendorName, email: options.email, contact: options.phone },
      theme: { color: "#E91E63" },
      modal: {
        ondismiss: () => {
          if (!isResolved) {
            isResolved = true;
            reject(new Error(lastFailureMessage || "Payment cancelled"));
          }
        },
      },
      handler: (response: RazorpayCheckoutResult) => {
        if (isResolved) return;
        isResolved = true;
        resolve(response);
      },
    });
    checkout.on("payment.failed", (response) => {
      if (!isResolved) {
        // Razorpay keeps Checkout open so the customer can retry the same order.
        // Settle only on success or dismissal, otherwise a retry's success is lost.
        lastFailureMessage = response?.error?.description ?? "Payment failed";
      }
    });
    checkout.open();
  });
}
