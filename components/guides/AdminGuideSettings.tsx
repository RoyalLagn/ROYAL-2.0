import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { CirclePlay, ExternalLink, Plus, Save, Trash2 } from "lucide-react-native";
import { VideoGuideService, type VideoGuide, type VideoGuideInput } from "@/services/videoGuides";
import { guideVideoSource, type GuideAudience } from "@/lib/videoGuides";
import { useAppFeedback } from "@/context/AppFeedbackContext";

type Draft = VideoGuideInput & { key: string };
const toDraft = (row: VideoGuide): Draft => ({ id: row.id, key: row.id, title: row.title, videoUrl: row.video_url });
const emptyDraft = (): Draft => ({ key: `new-${Date.now()}-${Math.random().toString(36).slice(2)}`, title: "", videoUrl: "" });

export default function AdminGuideSettings() {
  const { showSuccess, showError } = useAppFeedback();
  const [audience, setAudience] = useState<GuideAudience>("public");
  const [drafts, setDrafts] = useState<Record<GuideAudience, Draft[]>>({ public: [], vendor: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [publicRows, vendorRows] = await Promise.all([VideoGuideService.list("public"), VideoGuideService.list("vendor")]);
      setDrafts({ public: publicRows.map(toDraft), vendor: vendorRows.map(toDraft) });
      setError(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Video guides could not be loaded."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const visible = drafts[audience];
  const audienceLabel = audience === "public" ? "Public site" : "Vendor dashboard";
  const validationMessage = useMemo(() => {
    for (const draft of visible) {
      if (!draft.title.trim()) return "Every video needs a title.";
      if (!draft.videoUrl.trim()) return "Every video needs a YouTube URL.";
      try {
        const source = guideVideoSource(draft.videoUrl);
        if (!source?.url.startsWith("https://www.youtube-nocookie.com/embed/")) return "Enter a valid YouTube video URL.";
      } catch (cause) { return cause instanceof Error ? cause.message : "Enter a valid YouTube video URL."; }
    }
    return null;
  }, [visible]);
  const update = (key: string, values: Partial<Draft>) => setDrafts((current) => ({ ...current, [audience]: current[audience].map((draft) => draft.key === key ? { ...draft, ...values } : draft) }));
  const add = () => setDrafts((current) => ({ ...current, [audience]: [...current[audience], emptyDraft()] }));
  const remove = (draft: Draft) => {
    const run = async () => {
      try {
        if (draft.id) await VideoGuideService.remove(draft.id);
        setDrafts((current) => ({ ...current, [audience]: current[audience].filter((item) => item.key !== draft.key) }));
        showSuccess("Video guide removed.");
      } catch (cause) { showError(cause instanceof Error ? cause.message : "Video guide could not be removed."); }
    };
    if (!draft.id) { void run(); return; }
    Alert.alert("Remove video guide?", `“${draft.title}” will no longer appear for ${audienceLabel.toLowerCase()} users.`, [
      { text: "Keep video", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void run() },
    ]);
  };
  const save = async () => {
    if (saving || validationMessage || !visible.length) return;
    setSaving(true);
    try {
      const rows = await VideoGuideService.saveAll(audience, visible);
      setDrafts((current) => ({ ...current, [audience]: rows.map(toDraft) }));
      showSuccess(`${audienceLabel} video guides saved.`);
    } catch (cause) { showError(cause instanceof Error ? cause.message : "Video guides could not be saved."); }
    finally { setSaving(false); }
  };

  return <View className="gap-5">
    <View className="bg-card border border-border rounded-2xl p-2 flex-row" style={styles.segmentedControl}>
      {(["public", "vendor"] as GuideAudience[]).map((item) => { const selected = item === audience; return <Pressable key={item} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => setAudience(item)} className={`flex-1 min-h-11 rounded-xl items-center justify-center px-3 ${selected ? "bg-primary" : "bg-transparent"}`}><Text className={`text-xs font-bold ${selected ? "text-white" : "text-muted-foreground"}`}>{item === "public" ? `Public site (${drafts.public.length})` : `Vendor dashboard (${drafts.vendor.length})`}</Text></Pressable>; })}
    </View>
    <View className="flex-row items-center justify-between flex-wrap" style={{ gap: 12 }}>
      <View className="flex-1 min-w-[220px]"><Text className="text-foreground text-base font-bold">{audienceLabel} videos</Text><Text className="text-muted-foreground text-xs leading-5 mt-1">Videos appear below in this same order.</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Add ${audienceLabel} video`} onPress={add} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}><Plus size={17} color="#062B63" /><Text style={styles.addLabel}>Add video</Text></Pressable>
    </View>
    {loading ? <View style={styles.state}><ActivityIndicator color="#E91E63" /><Text className="text-muted-foreground text-xs mt-3">Loading video guides…</Text></View>
      : error ? <View style={styles.state}><Text className="text-red-700 text-sm text-center">{error}</Text><Pressable onPress={() => void load()} style={styles.retryButton}><Text className="text-primary font-bold text-xs">Try again</Text></Pressable></View>
      : !visible.length ? <View style={styles.state}><View className="w-12 h-12 rounded-2xl bg-primary/10 items-center justify-center"><CirclePlay size={24} color="#E91E63" /></View><Text className="text-foreground text-sm font-bold mt-3">No {audienceLabel.toLowerCase()} videos yet</Text><Text className="text-muted-foreground text-xs text-center leading-5 mt-1">Add the first YouTube guide so users can learn without leaving RoyalLagn.</Text><Pressable onPress={add} style={styles.emptyButton}><Plus size={16} color="#FFFFFF" /><Text className="text-white text-xs font-bold">Add first video</Text></Pressable></View>
      : <View className="gap-3">{visible.map((draft, index) => <View key={draft.key} className="bg-card border border-border rounded-2xl p-4 md:p-5" style={styles.videoCard}>
        <View className="flex-row items-center justify-between mb-4"><View className="flex-row items-center gap-3"><View className="w-9 h-9 rounded-xl bg-primary/10 items-center justify-center"><Text className="text-primary text-xs font-black">{index + 1}</Text></View><View><Text className="text-foreground text-sm font-bold">Video {index + 1}</Text><Text className="text-muted-foreground text-xs mt-0.5">YouTube guide</Text></View></View><Pressable accessibilityRole="button" accessibilityLabel={`Remove video ${index + 1}`} onPress={() => remove(draft)} style={({ pressed }) => [styles.deleteButton, pressed && styles.pressed]}><Trash2 size={16} color="#B42318" /></Pressable></View>
        <Text className="text-foreground text-xs font-semibold mb-2">Video title</Text><TextInput value={draft.title} onChangeText={(title) => update(draft.key, { title })} editable={!saving} maxLength={120} placeholder="Example: How to book a wedding photographer" placeholderTextColor="#94878D" className="min-h-12 px-4 rounded-xl border border-border bg-background text-foreground text-sm" />
        <Text className="text-foreground text-xs font-semibold mt-4 mb-2">YouTube URL</Text><View className="flex-row items-center border border-border rounded-xl bg-background px-3"><ExternalLink size={16} color="#676E7C" /><TextInput value={draft.videoUrl} onChangeText={(videoUrl) => update(draft.key, { videoUrl })} editable={!saving} placeholder="https://www.youtube.com/watch?v=…" placeholderTextColor="#94878D" autoCapitalize="none" autoCorrect={false} keyboardType="url" className="flex-1 min-h-12 px-3 text-foreground text-sm" /></View>
      </View>)}</View>}
    {!loading && !error && visible.length ? <View className="items-end gap-2">{validationMessage ? <Text accessibilityRole="alert" className="text-red-600 text-xs">{validationMessage}</Text> : null}<Pressable accessibilityRole="button" accessibilityState={{ disabled: saving || Boolean(validationMessage) }} disabled={saving || Boolean(validationMessage)} onPress={() => void save()} style={({ pressed }) => [styles.saveButton, (saving || validationMessage) && styles.disabled, pressed && styles.pressed]}>{saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Save size={17} color="#FFFFFF" />}<Text className="text-white text-xs font-bold">{saving ? "Saving videos…" : `Save ${audienceLabel} videos`}</Text></Pressable></View> : null}
  </View>;
}

const styles = StyleSheet.create({
  segmentedControl: { maxWidth: 560 }, addButton: { minHeight: 44, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, borderColor: "#D7DFEA", backgroundColor: "#F5F8FC", flexDirection: "row", alignItems: "center", gap: 8 }, addLabel: { color: "#062B63", fontSize: 13, fontWeight: "800" },
  state: { minHeight: 260, borderWidth: 1, borderColor: "#E2E5EA", borderStyle: "dashed", borderRadius: 18, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", padding: 24 }, retryButton: { minHeight: 44, paddingHorizontal: 16, justifyContent: "center" }, emptyButton: { minHeight: 44, marginTop: 16, paddingHorizontal: 18, borderRadius: 12, backgroundColor: "#E91E63", flexDirection: "row", alignItems: "center", gap: 8 },
  videoCard: { shadowColor: "#4A2737", shadowOpacity: 0.04, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }, deleteButton: { width: 44, height: 44, borderRadius: 12, backgroundColor: "#FFF1F1", alignItems: "center", justifyContent: "center" }, saveButton: { minHeight: 46, minWidth: 190, borderRadius: 12, paddingHorizontal: 18, backgroundColor: "#062B63", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.74 },
});
