import React from "react";
import { ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { ResponsiveContainer } from "@/components/responsive/ResponsiveContainer";
import AdminGuideSettings from "@/components/guides/AdminGuideSettings";
import AdminFooter from "@/components/AdminFooter";

export default function AdminVideoGuides() {
  return <SafeAreaView className="flex-1 bg-background" edges={["top", "left", "right"]}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 80 }}><ResponsiveContainer><AdminPageHeader title="Video Guide" subtitle="Publish separate YouTube tutorials for public customers and vendor dashboard users." /><AdminGuideSettings /></ResponsiveContainer></ScrollView><AdminFooter activeTab="profile" /></SafeAreaView>;
}
