import React, { useCallback, useEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { CheckCircle2, Download } from "lucide-react-native";
import { royalAdmin } from "@/components/admin/dashboard/adminDashboardTheme";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

type TeamPwaWindow = Window & {
  __royalLagnTeamInstallPrompt?: InstallPromptEvent | null;
  __royalLagnSyncPwaMetadata?: () => void;
};

function isStandalone() {
  if (Platform.OS !== "web" || typeof window === "undefined") return false;
  return window.location.hostname === "team.royallagn.com" && (window.matchMedia("(display-mode: standalone)").matches
    || Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone));
}

export function TeamPwaInstallControl({ compact, variant = "header" }: { compact: boolean; variant?: "header" | "drawer" }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone);
  const [installing, setInstalling] = useState(false);
  const [promptChecked, setPromptChecked] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const browserWindow = window as TeamPwaWindow;
    browserWindow.__royalLagnSyncPwaMetadata?.();
    setInstallPrompt(browserWindow.__royalLagnTeamInstallPrompt ?? null);

    const onPromptReady = () => {
      setInstallPrompt(browserWindow.__royalLagnTeamInstallPrompt ?? null);
      setPromptChecked(true);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
      browserWindow.__royalLagnTeamInstallPrompt = null;
    };
    window.addEventListener("royallagn-team-install-ready", onPromptReady);
    window.addEventListener("appinstalled", onInstalled);
    const timer = window.setTimeout(() => setPromptChecked(true), 2500);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("royallagn-team-install-ready", onPromptReady);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (installed) return;
    const teamOrigin = process.env.EXPO_PUBLIC_TEAM_PORTAL_ORIGIN;
    if (teamOrigin && window.location.origin !== new URL(teamOrigin).origin) {
      window.location.assign(new URL("/team-install.html", teamOrigin).href);
      return;
    }
    if (!installPrompt) {
      window.location.assign("/team-install.html");
      return;
    }
    setInstalling(true);
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      setInstallPrompt(null);
      (window as TeamPwaWindow).__royalLagnTeamInstallPrompt = null;
    } catch {
      window.location.assign("/team-install.html");
    } finally {
      setInstalling(false);
    }
  }, [installPrompt, installed]);

  return (
    <View style={variant === "drawer" ? styles.drawerWrap : undefined}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={installed ? "Team Portal installed" : "Install Team Portal"}
        accessibilityState={{ disabled: installed || installing || (!installPrompt && !promptChecked) }}
        disabled={installed || installing || (!installPrompt && !promptChecked)}
        onPress={() => void install()}
        style={({ pressed }) => [
          variant === "drawer" ? styles.drawerButton : styles.headerButton,
          compact && styles.compactButton,
          pressed && styles.pressed,
        ]}
      >
        {installed
          ? <CheckCircle2 size={16} color={royalAdmin.navyMuted} />
          : <Download size={16} color={royalAdmin.navy} />}
        {!compact ? (
          <View style={styles.copy}>
            <Text style={styles.label}>
              {installed ? "Team Portal installed" : installing ? "Opening installer…" : !promptChecked ? "Preparing installer…" : "Install Team Portal"}
            </Text>
            {variant === "drawer" && !installed ? <Text style={styles.hint}>Open as a standalone app</Text> : null}
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  drawerWrap: { width: "100%" },
  drawerButton: { minHeight: 48, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: royalAdmin.border, backgroundColor: royalAdmin.blueSoft, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 10 },
  headerButton: { minHeight: 40, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: royalAdmin.border, backgroundColor: royalAdmin.surface, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7 },
  compactButton: { width: 40, paddingHorizontal: 0 },
  copy: { flex: 1, minWidth: 0 },
  label: { color: royalAdmin.navy, fontSize: 12, lineHeight: 17, fontWeight: "800" },
  hint: { color: royalAdmin.navyMuted, fontSize: 10, lineHeight: 14, marginTop: 1 },
  pressed: { opacity: 0.72 },
});
