import { supabase } from "@/services/supabase";
import { ADMIN_MFA_DEV_BYPASS_ENABLED } from "@/services/adminMfaPolicy";
import { TeamAuthError, verifyTeamRoleSession, verifyTeamSession, type TeamIdentity } from "@/services/teamAuth";

export type TeamMfaRequirement = "setup" | "verify";
export type TeamMfaState = { currentLevel: string | null; requirement: TeamMfaRequirement | null; factorId: string | null };
export type TeamMfaEnrollment = { factorId: string; authenticatorUri: string; secret: string };
const CODE_PATTERN = /^\d{6}$/;
let activeEnrollment: Promise<TeamMfaEnrollment> | null = null;
const verifiedFactor = <T extends { status?: string }>(items: T[]) => items.find(item => item.status === "verified") ?? null;

export async function getTeamMfaState(): Promise<TeamMfaState> {
  await verifyTeamRoleSession(undefined, false);
  if (ADMIN_MFA_DEV_BYPASS_ENABLED) return { currentLevel: null, requirement: null, factorId: null };
  const [assurance, factors] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.auth.mfa.listFactors()]);
  if (assurance.error) throw assurance.error; if (factors.error) throw factors.error;
  const verified = verifiedFactor(factors.data.totp);
  return { currentLevel: assurance.data.currentLevel, requirement: assurance.data.currentLevel === "aal2" ? null : verified ? "verify" : "setup", factorId: verified?.id ?? null };
}

async function createEnrollment(): Promise<TeamMfaEnrollment> {
  await verifyTeamRoleSession(undefined, false);
  const factors = await supabase.auth.mfa.listFactors();
  if (factors.error) throw factors.error;
  if (verifiedFactor(factors.data.totp)) throw new TeamAuthError("Authenticator is already configured for this account.", "mfa_required");
  for (const factor of factors.data.totp) if (factor.status !== "verified") { const result = await supabase.auth.mfa.unenroll({ factorId: factor.id }); if (result.error) throw result.error; }
  const enrollment = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `RoyalLagn Team ${Date.now().toString(36)}` });
  if (enrollment.error?.code === "mfa_totp_enroll_not_enabled") throw new Error("Authenticator sign-in is not enabled for this project. Enable TOTP in Supabase Authentication settings.");
  if (enrollment.error?.code === "too_many_enrolled_mfa_factors") throw new Error("This account has reached the Authenticator factor limit. Remove an old factor before continuing.");
  if (enrollment.error) throw enrollment.error;
  return { factorId: enrollment.data.id, authenticatorUri: enrollment.data.totp.uri, secret: enrollment.data.totp.secret };
}
export function beginTeamMfaEnrollment() { if (activeEnrollment) return activeEnrollment; activeEnrollment = createEnrollment().finally(() => { activeEnrollment = null; }); return activeEnrollment; }
export async function verifyTeamMfaCode(factorId: string, code: string): Promise<TeamIdentity> {
  const normalized = code.trim(); if (!CODE_PATTERN.test(normalized)) throw new Error("Enter the complete 6-digit Authenticator code.");
  await verifyTeamRoleSession(undefined, false);
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: normalized }); if (error) throw error;
  return verifyTeamSession(undefined, false);
}
export function getTeamMfaError(error: unknown, fallback: string) { const message = error instanceof Error ? error.message : ""; if (/invalid.*(code|totp)|code.*invalid|mfa.*verify/i.test(message)) return "That Authenticator code is invalid or expired. Enter the current code."; if (/already.*(configured|factor)|factor.*already/i.test(message)) return "Authenticator is already configured. Continue to verification."; if (/rate|too many/i.test(message)) return "Too many attempts. Wait briefly and try again."; if (/network|fetch/i.test(message)) return "Network error. Check your connection and try again."; return message || fallback; }
