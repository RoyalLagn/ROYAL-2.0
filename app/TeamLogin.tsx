import React, { useEffect, useRef, useState } from "react";
import { Platform, Text, TextInput, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { Mail } from "lucide-react-native";
import { AuthField } from "@/components/auth/AuthField";
import { AuthAlert, AuthLinkButton, AuthSubmitButton } from "@/components/auth/AuthPrimitives";
import { AuthScreenLayout } from "@/components/auth/AuthScreenLayout";
import { PasswordField } from "@/components/auth/PasswordField";
import { useTeamAuth } from "@/context/TeamAuthContext";
import { getTeamAuthError, loginTeam, TEAM_PORTAL_EMAIL } from "@/services/teamAuth";
import { getTeamMfaState } from "@/services/teamMfa";
import { validateEmail } from "@/utils/authValidation";

export default function TeamLoginScreen() { if (Platform.OS !== "web") return <Redirect href="/(tabs)" />; return <WebTeamLogin />; }
function WebTeamLogin() {
  const router = useRouter(); const passwordRef = useRef<TextInput>(null);
  const { isTeamAuthenticated, loading: restoring, refresh } = useTeamAuth();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  useEffect(() => { if (!restoring && isTeamAuthenticated) router.replace("/team"); }, [isTeamAuthenticated, restoring, router]);
  const submit = async () => {
    if (loading) return; if (!validateEmail(email)) return setError("Enter a valid team email address."); if (!password) return setError("Password is required.");
    setLoading(true); setError("");
    try { const identity = await loginTeam(email, password); const mfa = await getTeamMfaState(); if (mfa.requirement) { router.replace(mfa.requirement === "setup" ? "/TeamMfaSetup" : "/TeamMfaVerify"); return; } await refresh(identity.session); router.replace("/team"); }
    catch (caught) { setError(getTeamAuthError(caught, "Unable to sign in.")); } finally { setLoading(false); }
  };
  return <AuthScreenLayout backRoute="/(tabs)" eyebrow="Team Portal" title="Team Portal sign in" subtitle="Secure access for the authorised RoyalLagn team account.">
    <View className="gap-4"><AuthField label="Team email" required icon={Mail} value={email} onChangeText={value => { setEmail(value); setError(""); }} placeholder={TEAM_PORTAL_EMAIL} keyboardType="email-address" textContentType="emailAddress" autoComplete="email" returnKeyType="next" onSubmitEditing={() => passwordRef.current?.focus()} />
      <PasswordField ref={passwordRef} value={password} onChangeText={value => { setPassword(value); setError(""); }} placeholder="Enter your password" onSubmitEditing={() => void submit()} />
      {error ? <AuthAlert tone="error" message={error} /> : null}<AuthSubmitButton label="Continue securely" loadingLabel="Verifying account…" loading={loading || restoring} onPress={() => void submit()} />
      <View className="border-t border-border pt-4"><Text className="text-muted-foreground text-small text-center">Access is restricted to the authorised RoyalLagn team account and requires Authenticator verification.</Text><AuthLinkButton onPress={() => router.replace("/(tabs)")}><Text className="text-primary text-body font-semibold">Return to RoyalLagn</Text></AuthLinkButton></View>
    </View></AuthScreenLayout>;
}
