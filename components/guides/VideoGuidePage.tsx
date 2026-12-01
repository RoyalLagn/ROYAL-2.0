import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { ArrowLeft, CirclePlay, ExternalLink, RefreshCw } from "lucide-react-native";
import { VideoGuideService, type VideoGuide } from "@/services/videoGuides";
import { guideVideoSource, type GuideAudience } from "@/lib/videoGuides";
import { subscribeAdminTables } from "@/services/adminRealtime";
import { useAppTheme } from "@/components/ThemeProvider";
import PortfolioVideoPlayer from "@/components/vendor/PortfolioVideoPlayer";
import GuideEmbed from "./GuideEmbed";

export default function VideoGuidePage({ audience }: { audience: GuideAudience }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { colorScheme } = useAppTheme();
  const dark = colorScheme === "dark";
  const [guides, setGuides] = useState<VideoGuide[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = (await VideoGuideService.list(audience)).filter((row) => Boolean(row.video_url?.trim()));
      rows.forEach((row) => guideVideoSource(row.video_url));
      setGuides(rows);
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load video guides."); }
    finally { setLoading(false); }
  }, [audience]);
  useEffect(() => { void load(); return subscribeAdminTables("video-guide", ["video_guides"], () => void load()); }, [load]);
  const title = audience === "vendor" ? "Vendor Dashboard Video Guide" : "How to use RoyalLagn";
  const description = audience === "vendor" ? "Short walkthroughs for managing your profile, enquiries and vendor workspace." : "Simple walkthroughs to help you discover vendors and complete your booking journey.";
  const pageColors = useMemo(() => ({ background: dark ? "#070B14" : "#FCF9FB", surface: dark ? "#0E141F" : "#FFFFFF", border: dark ? "#232C3D" : "#F0D8E2", text: dark ? "#F5F5F5" : "#1F191C", muted: dark ? "#AAB1BD" : "#787178" }), [dark]);
  return <ScrollView style={{ flex: 1, backgroundColor: pageColors.background }} contentContainerStyle={[styles.content, { paddingHorizontal: width < 480 ? 16 : 24 }]}>
    <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={({ pressed }) => [styles.backButton, { borderColor: pageColors.border, backgroundColor: pageColors.surface }, pressed && styles.pressed]}><ArrowLeft size={18} color={pageColors.text} /><Text style={[styles.backText, { color: pageColors.text }]}>Back</Text></Pressable>
    <View style={styles.hero}><View style={styles.heroIcon}><CirclePlay size={24} color="#E91E63" /></View><View style={styles.heroCopy}><Text style={[styles.title, { color: pageColors.text }]}>{title}</Text><Text style={[styles.description, { color: pageColors.muted }]}>{description}</Text></View></View>
    {loading ? <View style={[styles.state, { borderColor: pageColors.border, backgroundColor: pageColors.surface }]}><ActivityIndicator color="#E91E63" /><Text style={[styles.stateText, { color: pageColors.muted }]}>Loading video guides…</Text></View>
      : error ? <View style={[styles.state, { borderColor: pageColors.border, backgroundColor: pageColors.surface }]}><Text style={styles.errorText}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void load()} style={styles.retryButton}><RefreshCw size={16} color="#FFFFFF" /><Text style={styles.retryText}>Try again</Text></Pressable></View>
      : !guides.length ? <View style={[styles.state, { borderColor: pageColors.border, backgroundColor: pageColors.surface }]}><CirclePlay size={30} color="#C6AAB5" /><Text style={[styles.emptyTitle, { color: pageColors.text }]}>Videos are coming soon</Text><Text style={[styles.stateText, { color: pageColors.muted }]}>The {audience === "vendor" ? "vendor dashboard" : "public site"} guide library has not been published yet.</Text></View>
      : <View style={styles.list}>{guides.map((guide, index) => { const source = guideVideoSource(guide.video_url); if (!source) return null; return <View key={guide.id} style={[styles.card, { borderColor: pageColors.border, backgroundColor: pageColors.surface }]}><View style={styles.cardHeading}><View style={styles.number}><Text style={styles.numberText}>{index + 1}</Text></View><Text style={[styles.cardTitle, { color: pageColors.text }]}>{guide.title}</Text></View><View style={styles.player}>{source.kind === "file" ? <PortfolioVideoPlayer uri={source.url} /> : <GuideEmbed url={source.url} />}</View><Pressable accessibilityRole="link" accessibilityLabel={`Open ${guide.title} on YouTube`} onPress={() => void Linking.openURL(guide.video_url)} style={({ pressed }) => [styles.externalButton, pressed && styles.pressed]}><ExternalLink size={15} color="#BE185D" /><Text style={styles.externalText}>Open video separately</Text></Pressable></View>; })}</View>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { width: "100%", maxWidth: 980, alignSelf: "center", paddingTop: 20, paddingBottom: 110, gap: 20 },
  backButton: { minHeight: 44, alignSelf: "flex-start", borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 8 }, backText: { fontSize: 13, fontWeight: "700" },
  hero: { flexDirection: "row", alignItems: "flex-start", gap: 14, paddingVertical: 8 }, heroIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: "#FCE7F3", alignItems: "center", justifyContent: "center" }, heroCopy: { flex: 1, minWidth: 0 }, title: { fontSize: 24, lineHeight: 30, fontWeight: "800" }, description: { maxWidth: 680, fontSize: 14, lineHeight: 21, marginTop: 5 },
  state: { minHeight: 300, borderWidth: 1, borderRadius: 20, alignItems: "center", justifyContent: "center", padding: 28 }, stateText: { maxWidth: 480, textAlign: "center", fontSize: 13, lineHeight: 20, marginTop: 10 }, errorText: { color: "#B42318", textAlign: "center", fontSize: 14, lineHeight: 21 }, emptyTitle: { fontSize: 16, fontWeight: "800", marginTop: 12 }, retryButton: { minHeight: 44, marginTop: 18, paddingHorizontal: 18, borderRadius: 12, backgroundColor: "#E91E63", flexDirection: "row", alignItems: "center", gap: 8 }, retryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  list: { gap: 18 }, card: { borderWidth: 1, borderRadius: 20, padding: 14, shadowColor: "#63374A", shadowOpacity: 0.06, shadowRadius: 18, shadowOffset: { width: 0, height: 8 } }, cardHeading: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 11, marginBottom: 12 }, number: { width: 34, height: 34, borderRadius: 11, backgroundColor: "#FCE7F3", alignItems: "center", justifyContent: "center" }, numberText: { color: "#BE185D", fontSize: 12, fontWeight: "900" }, cardTitle: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 21, fontWeight: "800" }, player: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000000", borderRadius: 14, overflow: "hidden" }, externalButton: { minHeight: 44, alignSelf: "flex-start", marginTop: 8, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 7 }, externalText: { color: "#BE185D", fontSize: 12, fontWeight: "700" }, pressed: { opacity: 0.72 },
});
