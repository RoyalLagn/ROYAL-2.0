import { dashboardPeriod, dashboardToday, type DashboardPeriodMode, type DashboardPeriod } from "@/lib/adminDashboardPeriod";
import type { DashboardStatistics, DashboardSection } from "@/types/adminDashboard";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AdminDashboardService } from "@/services/adminDashboardService";
import type { AdminDashboardSnapshot } from "@/types/adminDashboard";

type Value = {
  period: DashboardPeriod; periodMode: DashboardPeriodMode; periodDay: string;
  setPeriodMode: (mode: DashboardPeriodMode) => void; setPeriodDay: (day: string) => void;
  periodStatistics: DashboardSection<DashboardStatistics> | null; periodLoading: boolean;
  snapshot: AdminDashboardSnapshot | null;
  loading: boolean;
  refreshing: boolean;
  refresh: () => Promise<void>;
};

const AdminDashboardContext = createContext<Value | null>(null);

export function AdminDashboardProvider({ children }: { children: React.ReactNode }) {
  const [periodMode, setPeriodMode] = useState<DashboardPeriodMode>("monthly");
  const [periodDay, setPeriodDay] = useState(dashboardToday);
  const period = useMemo(() => dashboardPeriod(periodMode, periodDay), [periodMode, periodDay]);
  const [periodStatistics, setPeriodStatistics] = useState<DashboardSection<DashboardStatistics> | null>(null);
  const [periodLoading, setPeriodLoading] = useState(true);
  const [snapshot, setSnapshot] = useState<AdminDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    try {
      setSnapshot(await AdminDashboardService.load(force));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = AdminDashboardService.subscribe(
      () => {
        AdminDashboardService.invalidate();
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void load(true), 250);
      },
      (online) => {
        setSnapshot((current) => current
          ? {
              ...current,
              health: current.health.data
                ? {
                    data: { ...current.health.data, realtime: online ? "online" : "unavailable" },
                    error: current.health.error,
                  }
                : current.health,
            }
          : current);
      },
    );
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [load]);

  useEffect(() => {
    let current = true;
    setPeriodLoading(true); setPeriodStatistics(null);
    void AdminDashboardService.loadPeriodStatistics(period).then(result => {
      if (current) { setPeriodStatistics(result); setPeriodLoading(false); }
    });
    return () => { current = false; };
  }, [period, snapshot?.loadedAt]);

  const refresh = useCallback(() => load(true), [load]);
  const value = useMemo(
    () => ({ snapshot, loading, refreshing, refresh, period, periodMode, periodDay, setPeriodMode, setPeriodDay, periodStatistics, periodLoading }),
    [loading, refresh, refreshing, snapshot, period, periodMode, periodDay, periodStatistics, periodLoading],
  );
  return <AdminDashboardContext.Provider value={value}>{children}</AdminDashboardContext.Provider>;
}

export function useAdminDashboard() {
  const value = useContext(AdminDashboardContext);
  if (!value) throw new Error("useAdminDashboard must be used inside AdminDashboardProvider.");
  return value;
}
