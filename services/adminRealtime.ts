import { AppState, Platform } from "react-native";
import { supabase } from "@/services/supabase";

let sequence = 0;

/** Database events are hints to reload authoritative records, never replacement totals.
 * Reconcile after reconnect/resume and every minute, including when sockets fail.
 */
export function subscribeAdminTables(prefix: string, tables: string[], onChange: () => void, onStatus?: (online: boolean) => void) {
  const channel = supabase.channel(`${prefix}-${++sequence}`);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const refresh = () => {
    if (disposed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (!disposed) onChange(); }, 200);
  };
  tables.forEach(table => channel.on("postgres_changes", { event: "*", schema: "public", table }, refresh));
  channel.subscribe(status => {
    if (disposed) return;
    onStatus?.(status === "SUBSCRIBED");
    if (status === "SUBSCRIBED") refresh();
  });
  const poll = setInterval(refresh, 60_000);
  const state = AppState.addEventListener("change", value => { if (value === "active") refresh(); });
  if (Platform.OS === "web" && typeof window !== "undefined") window.addEventListener("focus", refresh);
  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    clearInterval(poll);
    state.remove();
    if (Platform.OS === "web" && typeof window !== "undefined") window.removeEventListener("focus", refresh);
    void supabase.removeChannel(channel);
  };
}
