import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/services/supabase";
import { normalizeEmail } from "@/services/publicAuth";
import { ADMIN_MFA_DEV_BYPASS_ENABLED } from "@/services/adminMfaPolicy";
import type { TeamMembership, TeamPermission } from "@/types/team";

export const TEAM_PORTAL_EMAIL = "royallagn@gmail.com";
export type TeamIdentity = { session: Session; user: User; membership: TeamMembership };
export type TeamAuthErrorCode = "invalid_credentials" | "unauthorized" | "disabled" | "missing_session" | "mfa_required";
export class TeamAuthError extends Error { constructor(message: string, readonly code: TeamAuthErrorCode) { super(message); this.name = "TeamAuthError"; } }

async function membershipForUser(userId: string): Promise<TeamMembership> {
  const { data: member, error: memberError } = await supabase.from("team_memberships").select("*").eq("user_id", userId).maybeSingle();
  if (memberError) throw memberError;
  if (member) {
    if (!member.is_active) throw new TeamAuthError("Your Team Portal account has been disabled.", "disabled");
    return { id: member.id, userId: member.user_id, email: member.email, fullName: member.full_name, phone: member.phone,
      permissions: (member.permissions || []) as TeamPermission[], isActive: member.is_active, createdBy: member.created_by,
      createdAt: member.created_at, updatedAt: member.updated_at };
  }
  const { data: profile, error: profileError } = await supabase.from("profiles").select("id,email,full_name,phone,role,is_active").eq("id", userId).maybeSingle();
  if (profileError) throw profileError;
  if (profile && (profile.role === "admin" || profile.role === "super_admin")) {
    if (!profile.is_active) throw new TeamAuthError("Your Team Portal account has been disabled.", "disabled");
    return { id: `admin-${profile.id}`, userId: profile.id, email: profile.email, fullName: profile.full_name || "Platform Admin", phone: profile.phone,
      permissions: ["payment_verifier", "finance_operator", "vendor_verifier", "marketing_teammate", "team_manager", "admin_owner"],
      isActive: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  }
  throw new TeamAuthError("You are not authorized to access the Team Portal.", "unauthorized");
}

async function localSignOut() { await supabase.auth.signOut({ scope: "local" }); }
export async function verifyTeamRoleSession(session?: Session | null, clearUnauthorized = false): Promise<TeamIdentity> {
  const current = session === undefined ? (await supabase.auth.getSession()).data.session : session;
  if (!current?.user) throw new TeamAuthError("Team Portal session required.", "missing_session");
  if (normalizeEmail(current.user.email || "") !== TEAM_PORTAL_EMAIL) {
    if (clearUnauthorized) await localSignOut();
    throw new TeamAuthError("This account is not authorized to access the Team Portal.", "unauthorized");
  }
  try { return { session: current, user: current.user, membership: await membershipForUser(current.user.id) }; }
  catch (error) { if (clearUnauthorized && error instanceof TeamAuthError && ["unauthorized", "disabled"].includes(error.code)) await localSignOut(); throw error; }
}
export async function verifyTeamSession(session?: Session | null, clearUnauthorized = false): Promise<TeamIdentity> {
  const identity = await verifyTeamRoleSession(session, clearUnauthorized);
  if (ADMIN_MFA_DEV_BYPASS_ENABLED) return identity;
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  if (data.currentLevel !== "aal2") throw new TeamAuthError("Authenticator verification required.", "mfa_required");
  return identity;
}
export async function loginTeam(email: string, password: string): Promise<TeamIdentity> {
  const normalizedEmail = normalizeEmail(email);
  if (normalizedEmail !== TEAM_PORTAL_EMAIL) throw new TeamAuthError("Invalid email or password.", "invalid_credentials");
  const { data, error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
  if (error || !data.session) throw new TeamAuthError("Invalid email or password.", "invalid_credentials");
  return verifyTeamRoleSession(data.session, true);
}
export async function logoutTeam() { const { error } = await supabase.auth.signOut({ scope: "local" }); if (error) throw error; }
export function getTeamAuthError(error: unknown, fallback: string) { if (error instanceof TeamAuthError) return error.message; const message = error instanceof Error ? error.message : ""; if (/invalid.*credentials/i.test(message)) return "Invalid email or password."; if (/network|fetch/i.test(message)) return "Network error. Check your connection and try again."; return message || fallback; }

export const TeamAuthService = {
  async getCurrentTeamMembership() { try { return (await verifyTeamRoleSession()).membership; } catch { return null; } },
  hasPermission(membership: TeamMembership | null, permission: TeamPermission) { return Boolean(membership?.isActive && (membership.permissions.includes("admin_owner") || membership.permissions.includes(permission))); },
  canVerifyPayments(membership: TeamMembership | null) { return this.hasPermission(membership, "payment_verifier") || this.hasPermission(membership, "team_manager"); },
  canHandleFinance(membership: TeamMembership | null) { return this.hasPermission(membership, "finance_operator") || this.hasPermission(membership, "team_manager"); },
  canVerifyVendors(membership: TeamMembership | null) { return this.hasPermission(membership, "vendor_verifier") || this.hasPermission(membership, "team_manager"); },
  isMarketingTeammate(membership: TeamMembership | null) { return this.hasPermission(membership, "marketing_teammate"); },
  isTeamManager(membership: TeamMembership | null) { return this.hasPermission(membership, "team_manager") || this.hasPermission(membership, "admin_owner"); },
  isAdminOwner(membership: TeamMembership | null) { return this.hasPermission(membership, "admin_owner"); },
};
