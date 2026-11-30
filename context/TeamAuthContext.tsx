import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/services/supabase";
import { logoutTeam, verifyTeamSession, TeamAuthError, type TeamIdentity } from "@/services/teamAuth";
import { getTeamMfaState, type TeamMfaRequirement } from "@/services/teamMfa";
import { TeamAuthService } from "@/services/teamAuth";
import type { TeamMembership } from "@/types/team";

type TeamAuthContextType = {
  user: User | null; membership: TeamMembership | null; loading: boolean; isTeamAuthenticated: boolean;
  mfaRequirement: TeamMfaRequirement | null; refresh: (session?: Session | null) => Promise<TeamIdentity | null>;
  isTeamMember: boolean; canVerifyPayments: boolean; canHandleFinance: boolean; canVerifyVendors: boolean;
  isMarketing: boolean; isManager: boolean; isAdmin: boolean; signOut: () => Promise<void>;
};
const TeamAuthContext = createContext<TeamAuthContextType | null>(null);

export function TeamAuthProvider({ children }: { children: React.ReactNode }) {
  const [identity, setIdentity] = useState<TeamIdentity | null>(null);
  const identityRef = useRef<TeamIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaRequirement, setMfaRequirement] = useState<TeamMfaRequirement | null>(null);
  useEffect(() => { identityRef.current = identity; }, [identity]);
  const refresh = useCallback(async (session?: Session | null) => {
    if (!identityRef.current) setLoading(true);
    try { const verified = await verifyTeamSession(session, false); setIdentity(verified); setMfaRequirement(null); return verified; }
    catch (error) {
      if (error instanceof TeamAuthError && error.code === "mfa_required") {
        setIdentity(null); try { setMfaRequirement((await getTeamMfaState()).requirement); } catch { setMfaRequirement(null); }
      } else if (error instanceof TeamAuthError) { setIdentity(null); setMfaRequirement(null); }
      return null;
    } finally { setLoading(false); }
  }, []);
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => { if (!mounted) return; data.session ? void refresh(data.session) : setLoading(false); }).catch(() => { if (mounted) setLoading(false); });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => { if (!mounted) return; if (event === "SIGNED_OUT" || !session) { setIdentity(null); setMfaRequirement(null); setLoading(false); return; } setTimeout(() => { if (mounted) void refresh(session); }, 0); });
    return () => { mounted = false; listener.subscription.unsubscribe(); };
  }, [refresh]);
  const signOut = useCallback(async () => { await logoutTeam(); setIdentity(null); setMfaRequirement(null); }, []);
  const membership = identity?.membership ?? null;
  const value = useMemo<TeamAuthContextType>(() => ({
    user: identity?.user ?? null, membership, loading, isTeamAuthenticated: Boolean(identity), mfaRequirement, refresh,
    isTeamMember: Boolean(membership?.isActive), canVerifyPayments: TeamAuthService.canVerifyPayments(membership),
    canHandleFinance: TeamAuthService.canHandleFinance(membership), canVerifyVendors: TeamAuthService.canVerifyVendors(membership),
    isMarketing: TeamAuthService.isMarketingTeammate(membership), isManager: TeamAuthService.isTeamManager(membership),
    isAdmin: TeamAuthService.isAdminOwner(membership), signOut,
  }), [identity, loading, membership, mfaRequirement, refresh, signOut]);
  return <TeamAuthContext.Provider value={value}>{children}</TeamAuthContext.Provider>;
}
export function useTeamAuth() { const value = useContext(TeamAuthContext); if (!value) throw new Error("useTeamAuth must be used inside TeamAuthProvider."); return value; }
