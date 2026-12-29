"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase/client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { officerRoleLabel } from "@/lib/officer-directory";
import { getCallSignLabel } from "@/lib/constants/tncpCallSigns";
import { todayInLagos } from "@/lib/lagos-date";

type JourneyStatusDatum = {
  status: string;
  count: number;
};

type IncidentSeverityDatum = {
  severity: string;
  count: number;
};

type RoleDatum = {
  role: string;
  count: number;
};

type TimeSeriesDatum = {
  date: string;
  label: string;
  count: number;
};

// The order of a journey, then how it ended.
const STATUS_ORDER = ["planned", "planning", "scheduled", "first_course", "cocktail", "chapman", "dessert", "broken_arrow", "completed", "cancelled"];

/** The call sign as it is said everywhere else; other statuses in plain words. */
export const journeyStatusLabel = (status: string) =>
  getCallSignLabel(status) ?? status.replace(/_/g, " ").replace(/^\w/, (first) => first.toUpperCase());

const PAGE_SIZE = 1000;

/**
 * Every row of a read, a page at a time. The API cuts one answer off at its row
 * limit without a word, which made the counts wrong once a table outgrew it.
 */
export async function readAllRows<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE_SIZE) return rows;
  }
}

export function countBy(values: ReadonlyArray<string | null | undefined>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** The last seven Lagos days, today last, with how many of `dates` fall on each. */
export function lastSevenDays(dates: ReadonlyArray<string | null>, now: Date = new Date()): TimeSeriesDatum[] {
  const perDay = countBy(dates.map((date) => {
    const at = new Date(date ?? "");
    return Number.isNaN(at.getTime()) ? null : todayInLagos(at);
  }));
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(now.getTime() - (6 - index) * 24 * 60 * 60 * 1000);
    const date = todayInLagos(day);
    const label = day.toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" });
    return { date, label, count: perDay.get(date) ?? 0 };
  });
}

const INCIDENT_SEVERITY_LABELS: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  critical: "Critical",
};

// The officer directory's own labels ("Head, November (Den)"), so the chart
// never shows raw role keys such as "Head Noscar Den".
const formatRoleLabel = (role: string) => (role === "unknown" ? "Unknown" : officerRoleLabel(role));

const CHART_COLORS = {
  primary: "#F26522",
  primarySoft: "#FED7AA",
  amber: "#F59E0B",
  green: "#22C55E",
  red: "#EF4444",
  critical: "#991B1B",
  slate: "#64748B",
};

/** `refreshKey` changes when the officer taps Refresh; otherwise an answer is good for five minutes. */
export function DashboardCharts({ refreshKey = 0 }: { refreshKey?: number }) {
  const supabase = createClient();
  const analytics = useQuery({
    queryKey: ["dashboard-analytics", refreshKey],
    staleTime: 5 * 60 * 1000,
    placeholderData: (previous) => previous,
    queryFn: async () => {
      const [journeys, incidents, users] = await Promise.all([
        readAllRows<{ status: string | null; created_at: string | null }>((from, to) => supabase.from("journeys").select("status, created_at")
          .or("is_deleted.is.null,is_deleted.eq.false").order("id").range(from, to)),
        readAllRows<{ severity: string | null; created_at: string | null }>((from, to) => supabase.from("incidents").select("severity, created_at").order("id").range(from, to)),
        readAllRows<{ role: string | null }>((from, to) => supabase.from("users").select("role").order("id").range(from, to)),
      ]);
      const place = (status: string) => { const at = STATUS_ORDER.indexOf(status); return at === -1 ? STATUS_ORDER.length : at; };
      return {
        journeyStatus: [...countBy(journeys.map((row) => row.status))].map(([status, count]): JourneyStatusDatum => ({ status, count }))
          .sort((a, b) => place(a.status) - place(b.status) || a.status.localeCompare(b.status)),
        incidentSeverity: [...countBy(incidents.map((row) => row.severity))].map(([severity, count]): IncidentSeverityDatum => ({ severity, count })),
        roles: [...countBy(users.map((row) => row.role || "unknown"))].map(([role, count]): RoleDatum => ({ role, count })),
        journeyTrend: lastSevenDays(journeys.map((row) => row.created_at)),
        incidentTrend: lastSevenDays(incidents.map((row) => row.created_at)),
      };
    },
  });
  // The chart library's own animation, unless the phone asks for less motion.
  const animate = useMemo(() => typeof window !== "undefined" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, []);

  if (!analytics.data && !analytics.isError) {
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="h-56 rounded-xl skeleton" />
        <div className="h-56 rounded-xl skeleton" />
        <div className="h-56 rounded-xl skeleton" />
      </div>
    );
  }

  if (!analytics.data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Operational Analytics</CardTitle>
        </CardHeader>
        <CardContent>
          <ErrorState className="py-6" title="Could not load the analytics" onRetry={() => void analytics.refetch()} retrying={analytics.isFetching} />
        </CardContent>
      </Card>
    );
  }

  const {
    journeyStatus: journeyStatusData, incidentSeverity: incidentSeverityData, roles: roleData,
    journeyTrend: journeyTrendData, incidentTrend: incidentTrendData,
  } = analytics.data;

  return (
    <div
      className="space-y-6 rounded-2xl border border-orange-100/60 bg-card/95 p-4 shadow-sm backdrop-blur-sm animate-fade-in dark:border-orange-500/20"
    >
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Operational Analytics</h2>
          <p className="text-xs text-muted-foreground">
            Journeys, incidents and officers across TCNP operations.{analytics.isError && " Could not refresh: these are the last figures loaded."}
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Card className="group relative overflow-hidden border border-orange-100/60 bg-white/90 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary/60 dark:bg-slate-900/80 dark:border-orange-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Journeys by Status</CardTitle>
            <CardDescription className="text-xs">Distribution of journeys across key stages</CardDescription>
          </CardHeader>
          <CardContent className="h-56">
            {journeyStatusData.length === 0 ? (
              <p className="text-xs text-muted-foreground">No journeys yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={journeyStatusData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.3)" />
                  <XAxis
                    dataKey="status"
                    tickFormatter={journeyStatusLabel}
                    tick={{ fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: "rgba(148, 163, 184, 0.15)" }}
                    formatter={(value: any) => [value, "Journeys"]}
                    labelFormatter={(label) => journeyStatusLabel(String(label))}
                  />
                  <Bar
                    dataKey="count"
                    fill={CHART_COLORS.primary}
                    radius={[6, 6, 0, 0]}
                    isAnimationActive={animate}
                    animationDuration={700}
                    animationEasing="ease-out"
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="group relative overflow-hidden border border-orange-100/60 bg-white/90 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary/60 dark:bg-slate-900/80 dark:border-orange-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Incidents by Severity</CardTitle>
            <CardDescription className="text-xs">Open and historical incident distribution</CardDescription>
          </CardHeader>
          <CardContent className="h-56">
            {incidentSeverityData.length === 0 ? (
              <p className="text-xs text-muted-foreground">No incidents recorded yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={incidentSeverityData}
                    dataKey="count"
                    nameKey="severity"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={4}
                    isAnimationActive={animate}
                    animationDuration={800}
                    animationEasing="ease-out"
                  >
                    {incidentSeverityData.map((entry, index) => {
                      const severity = entry.severity;
                      const color =
                        severity === "low"
                          ? CHART_COLORS.green
                          : severity === "medium"
                            ? CHART_COLORS.amber
                            : severity === "high"
                              ? CHART_COLORS.red
                              : CHART_COLORS.critical;
                      return <Cell key={`cell-${index}`} fill={color} />;
                    })}
                  </Pie>
                  <Tooltip
                    formatter={(value: any, _name, ctx: any) => {
                      const severity = ctx?.payload?.severity;
                      return [value, INCIDENT_SEVERITY_LABELS[severity] ?? severity];
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card className="group relative overflow-hidden border border-orange-100/60 bg-white/90 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary/60 dark:bg-slate-900/80 dark:border-orange-500/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">Officers by Role</CardTitle>
            <CardDescription className="text-xs">Distribution of command and protocol roles</CardDescription>
          </CardHeader>
          <CardContent className="h-56">
            {roleData.length === 0 ? (
              <p className="text-xs text-muted-foreground">No officers found.</p>
            ) : (
              // A ranked list, not a line: roles are categories with no order
              // between them, and two dozen slanted axis labels overlapped
              // into an unreadable band.
              <ul className="h-full space-y-1.5 overflow-y-auto pr-1" aria-label="Officers by role">
                {[...roleData].sort((x, y) => y.count - x.count).map((entry) => {
                  const total = roleData.find((d) => d.role === entry.role)?.count ?? 0
                  const max = Math.max(...roleData.map((d) => d.count), 1)
                  return (
                    <li key={entry.role} className="grid grid-cols-[minmax(0,9.5rem)_1fr_2rem] large-text:grid-cols-[minmax(0,min(9.5rem,45%))_1fr_2rem] items-center gap-2 text-xs">
                      <span className="truncate text-muted-foreground" title={formatRoleLabel(entry.role)}>{formatRoleLabel(entry.role)}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <span className="block h-full rounded-full" style={{ width: `${Math.max((entry.count / max) * 100, total > 0 ? 3 : 0)}%`, backgroundColor: CHART_COLORS.primary }} />
                      </span>
                      <span className="text-right font-semibold tabular-nums text-foreground">{total}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {(journeyTrendData.length > 0 || incidentTrendData.length > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="group relative overflow-hidden border border-orange-100/60 bg-white/90 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary/60 dark:bg-slate-900/80 dark:border-orange-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Journey Volume (7 days)</CardTitle>
              <CardDescription className="text-xs">Daily journeys created</CardDescription>
            </CardHeader>
            <CardContent className="h-56">
              {journeyTrendData.length === 0 ? (
                <p className="text-xs text-muted-foreground">No journeys in the last 7 days.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={journeyTrendData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.3)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(value: any) => [value, "Journeys"]} />
                    <Line
                      type="monotone"
                      dataKey="count"
                      stroke={CHART_COLORS.primary}
                      strokeWidth={2}
                      dot={{ r: 3, strokeWidth: 1, stroke: "#ffffff" }}
                      activeDot={{ r: 5 }}
                      isAnimationActive={animate}
                      animationDuration={700}
                      animationEasing="ease-out"
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card className="group relative overflow-hidden border border-orange-100/60 bg-white/90 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:border-primary/60 dark:bg-slate-900/80 dark:border-orange-500/30">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">Incident Volume (7 days)</CardTitle>
              <CardDescription className="text-xs">Daily incidents logged</CardDescription>
            </CardHeader>
            <CardContent className="h-56">
              {incidentTrendData.length === 0 ? (
                <p className="text-xs text-muted-foreground">No incidents in the last 7 days.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={incidentTrendData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.3)" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(value: any) => [value, "Incidents"]} />
                    <Bar
                      dataKey="count"
                      fill={CHART_COLORS.red}
                      radius={[6, 6, 0, 0]}
                      isAnimationActive={animate}
                      animationDuration={700}
                      animationEasing="ease-out"
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
