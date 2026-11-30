import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { AuthAlert, AuthLinkButton, AuthSubmitButton } from "@/components/auth/AuthPrimitives";
import { AuthScreenLayout } from "@/components/auth/AuthScreenLayout";
import { OtpCodeField } from "@/components/auth/OtpCodeField";
import { useTeamAuth } from "@/context/TeamAuthContext";
import { getTeamMfaError, getTeamMfaState, verifyTeamMfaCode } from "@/services/teamMfa";
const LENGTH = 6;
export default function TeamMfaVerifyScreen() { if (Platform.OS !== "web") return <Redirect href="/(tabs)" />; return <WebTeamMfaVerify />; }
function WebTeamMfaVerify() {
  const router = useRouter(); const { refresh, signOut } = useTeamAuth(); const started = useRef(false);
  const [factorId, setFactorId] = useState(""); const [code, setCode] = useState(""); const [loading, setLoading] = useState(true); const [verifying, setVerifying] = useState(false); const [error, setError] = useState("");
  useEffect(() => { if (started.current) return; started.current = true; void (async () => { try { const state = await getTeamMfaState(); if (!state.requirement) { await refresh(); router.replace("/team"); return; } if (state.requirement === "setup" || !state.factorId) { router.replace("/TeamMfaSetup"); return; } setFactorId(state.factorId); } catch (cause) { setError(getTeamMfaError(cause, "Unable to load Authenticator verification.")); } finally { setLoading(false); } })(); }, [refresh, router]);
  const verify = async () => { if (!factorId || verifying || code.length !== LENGTH) return; setVerifying(true); setError(""); try { const identity = await verifyTeamMfaCode(factorId, code); await refresh(identity.session); router.replace("/team"); } catch (cause) { setCode(""); setError(getTeamMfaError(cause, "Unable to verify Authenticator.")); } finally { setVerifying(false); } };
  const cancel = async () => { await signOut(); router.replace("/TeamLogin"); };
  return <AuthScreenLayout backRoute="/TeamLogin" eyebrow="Team Security" title="Authenticator verification" subtitle="Enter the current 6-digit code from your Authenticator app." footer={<AuthLinkButton onPress={() => void cancel()} disabled={verifying}><Text className="text-muted-foreground text-body">Cancel and sign out</Text></AuthLinkButton>}><View className="gap-4">{loading ? <View className="items-center py-10"><ActivityIndicator size="small" /></View> : <><OtpCodeField length={LENGTH} value={code} onChange={value => { setCode(value); setError(""); }} onSubmit={() => void verify()} disabled={verifying || !factorId} />{error ? <AuthAlert tone="error" message={error} /> : null}<AuthSubmitButton label="Verify and open Team Portal" loadingLabel="Verifying…" loading={verifying} disabled={!factorId || code.length !== LENGTH} onPress={() => void verify()} /></>}</View></AuthScreenLayout>;
}
