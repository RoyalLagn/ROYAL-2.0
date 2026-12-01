import React, { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { CirclePlay } from "lucide-react-native";
import { isProtectedAdminRoute } from "@/admin/navigation";
import { isProtectedVendorRoute } from "@/vendor/navigation";

const REMINDER_INTERVAL_MS = 10 * 60 * 1000;
const REVEAL_DURATION_MS = 3000;
const SLIDE_DURATION_MS = 420;
const HIDDEN_OFFSET = 76;

export default function GuideShortcut() {
  const path = usePathname();
  const router = useRouter();
  const slide = useRef(new Animated.Value(HIDDEN_OFFSET)).current;
  const revealTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      slide.stopAnimation();
      slide.setValue(HIDDEN_OFFSET);
      return;
    }

    const animateTo = (value: number) => Animated.timing(slide, {
      toValue: value,
      duration: SLIDE_DURATION_MS,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: true,
    }).start();

    const reveal = () => {
      animateTo(0);
      if (revealTimeout.current) clearTimeout(revealTimeout.current);
      revealTimeout.current = setTimeout(() => animateTo(HIDDEN_OFFSET), REVEAL_DURATION_MS);
    };

    const interval = setInterval(reveal, REMINDER_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      if (revealTimeout.current) clearTimeout(revealTimeout.current);
      slide.stopAnimation();
    };
  }, [reduceMotion, slide]);

  if (isProtectedAdminRoute(path) || path.startsWith("/team") || /login|signup|otp|password|HowToUse|VendorVideoGuide/i.test(path)) return null;

  const vendor = isProtectedVendorRoute(path);
  return <View pointerEvents="box-none" style={styles.anchor}>
    <Animated.View style={[styles.motionWrap, reduceMotion ? styles.reducedMotionWrap : { transform: [{ translateX: slide }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={vendor ? "Open vendor dashboard video guide" : "Open public site video guide"}
        accessibilityHint="Opens video tutorials"
        onPress={() => router.push(vendor ? "/VendorVideoGuide" : "/HowToUse")}
        style={({ pressed }) => [styles.button, reduceMotion && styles.reducedMotionButton, pressed && styles.pressed]}
      >
        <CirclePlay size={20} color="#FFF" />
        {!reduceMotion ? <Text numberOfLines={1} style={styles.label}>Video Guide</Text> : null}
      </Pressable>
    </Animated.View>
  </View>;
}

const styles = StyleSheet.create({
  anchor: { position: "absolute", right: 0, bottom: 90, zIndex: 50, overflow: "visible" },
  motionWrap: { width: 132 },
  reducedMotionWrap: { width: 44, marginRight: 10 },
  button: { minHeight: 44, width: 132, paddingHorizontal: 12, borderTopLeftRadius: 22, borderBottomLeftRadius: 22, backgroundColor: "#C71654", flexDirection: "row", alignItems: "center", gap: 7, shadowColor: "#5E0B2A", shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.16, shadowRadius: 10, elevation: 4 },
  reducedMotionButton: { width: 44, paddingHorizontal: 0, justifyContent: "center", borderRadius: 22 },
  pressed: { opacity: 0.88 },
  label: { color: "#FFF", fontSize: 12, fontWeight: "700" },
});
