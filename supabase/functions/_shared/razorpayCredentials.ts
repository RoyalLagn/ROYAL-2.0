// Live remains the default. Test keys require an explicit server-side mode in an isolated test environment.
export function resolveRazorpayCredentials(readEnv: (name: string) => string | undefined) {
  const mode = readEnv("RAZORPAY_MODE")?.trim() || "live";
  if (mode !== "live" && mode !== "test") throw new Error("RAZORPAY_MODE must be live or test");
  const keyId = readEnv("RAZORPAY_KEY_ID")?.trim();
  const keySecret = readEnv("RAZORPAY_KEY_SECRET")?.trim();
  if (!keyId) throw new Error("RAZORPAY_KEY_ID is not configured");
  if (!keySecret) throw new Error("RAZORPAY_KEY_SECRET is not configured");
  if (!new RegExp(`^rzp_${mode}_[A-Za-z0-9]+$`).test(keyId)) {
    throw new Error(`RAZORPAY_KEY_ID must be a valid Razorpay ${mode} key ID`);
  }
  return { keyId, keySecret };
}
