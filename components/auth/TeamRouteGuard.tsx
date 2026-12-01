import React, { useEffect, useRef } from "react";
import { usePathname, useRouter } from "expo-router";
import { useTeamAuth } from "@/context/TeamAuthContext";
import PageLoader from "@/components/loading/PageLoader";

export const teamAuthRoutes = new Set(["/TeamLogin", "/TeamMfaSetup", "/TeamMfaVerify"]);
export function isProtectedTeamRoute(pathname: string) { return pathname === "/team" || pathname === "/TeamPortal" || pathname.startsWith("/team/"); }

export function TeamRouteGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(); const router = useRouter();
  const { loading, isTeamAuthenticated, mfaRequirement } = useTeamAuth();
  const protectedRoute = isProtectedTeamRoute(pathname); const redirecting = useRef(false);
  useEffect(() => {
    const shouldRedirect = protectedRoute && !loading && !isTeamAuthenticated;
    if (!shouldRedirect) { redirecting.current = false; return; }
    if (redirecting.current) return; redirecting.current = true;
    if (router.canDismiss()) router.dismissAll();
    router.replace(mfaRequirement === "setup" ? "/TeamMfaSetup" : mfaRequirement === "verify" ? "/TeamMfaVerify" : "/TeamLogin");
  }, [isTeamAuthenticated, loading, mfaRequirement, protectedRoute, router]);
  if (protectedRoute && (loading || !isTeamAuthenticated)) return <PageLoader />;
  return <>{children}</>;
}
