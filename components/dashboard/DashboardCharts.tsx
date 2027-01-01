"use client";

import { useQuery } from "@tanstack/react-query";
import { createClient } from "@/lib/supabase/client";
import { Section } from "@/components/route/PageParts";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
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

  if (!analytics.data && !analytics.isError) {
    return <div role="status"><Skeleton className="h-56 w-full rounded-xl" /><span className="sr-only">Loading the figures</span></div>;
  }

  if (!analytics.data) {
    return (
      <Section title="Operation in figures">
        <Card className="p-0"><ErrorState title="Could not load the analytics" onRetry={() => void analytics.refetch()} retrying={analytics.isFetching} /></Card>
      </Section>
    );
  }

  const { journeyStatus, incidentSeverity, roles, journeyTrend, incidentTrend } = analytics.data;
  const severityOrder = Object.keys(INCIDENT_SEVERITY_LABELS).reverse();

  return (
    <Section title="Operation in figures">
      {analytics.isError && <p role="status" className="mb-3 rounded-lg bg-warning-wash px-3.5 py-2.5 text-body text-foreground">Could not refresh. These are the last figures loaded.</p>}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        <Figure title="Journeys by call sign">
          <Bars label="Journeys by call sign" empty="No journeys yet." rows={journeyStatus.map((row) => ({ name: journeyStatusLabel(row.status), count: row.count }))} />
        </Figure>
        <Figure title="Incidents by severity" detail="Open and closed">
          <Bars
            label="Incidents by severity"
            empty="No incidents recorded yet."
            rows={[...incidentSeverity].sort((a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity)).map((row) => ({ name: INCIDENT_SEVERITY_LABELS[row.severity] ?? row.severity, count: row.count }))}
          />
        </Figure>
        <Figure title="Officers by role">
          {/* A ranked list: roles are categories with no order between them. */}
          <div className="max-h-72 overflow-y-auto">
            <Bars label="Officers by role" empty="No officers found." rows={[...roles].sort((a, b) => b.count - a.count).map((row) => ({ name: formatRoleLabel(row.role), count: row.count }))} />
          </div>
        </Figure>
        <Figure title="Journeys added, last 7 days"><Days label="Journeys added in the last 7 days" days={journeyTrend} /></Figure>
        <Figure title="Incidents, last 7 days"><Days label="Incidents in the last 7 days" days={incidentTrend} /></Figure>
      </div>
    </Section>
  );
}

function Figure({ title, detail, children }: { title: string; detail?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-card p-4 text-card-foreground">
      <h3 className="mb-3 text-row">{title}{detail && <span className="font-normal text-muted-foreground"> {detail}</span>}</h3>
      {children}
    </div>
  );
}

/** One bar for each name, its number at the end: nothing to hover, nothing told by colour. */
function Bars({ label, rows, empty }: { label: string; rows: { name: string; count: number }[]; empty: string }) {
  if (rows.length === 0) return <p className="text-body text-muted-foreground">{empty}</p>;
  const most = Math.max(...rows.map((row) => row.count), 1);
  return (
    <ul className="space-y-2" aria-label={label}>
      {rows.map((row) => (
        <li key={row.name} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.5rem] items-center gap-2 text-caption">
          <span className="min-w-0 break-words">{row.name}</span>
          <span className="h-2" aria-hidden="true"><span className="block h-full rounded-r-sm bg-foreground" style={{ width: `${Math.max((row.count / most) * 100, 2)}%` }} /></span>
          <span className="text-right font-bold tabular-nums">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

/** Seven days side by side, today last, each with its number above it. */
function Days({ label, days }: { label: string; days: TimeSeriesDatum[] }) {
  const most = Math.max(...days.map((day) => day.count), 1);
  return (
    <ol className="grid grid-cols-7 gap-1.5" aria-label={label}>
      {days.map((day) => (
        <li key={day.date} className="flex min-w-0 flex-col items-center text-caption">
          <span className="sr-only">{day.label}: {day.count}</span>
          <span className="flex h-28 w-full flex-col items-center justify-end border-b border-input" aria-hidden="true">
            <span className="font-bold tabular-nums">{day.count}</span>
            {day.count > 0 && <span className="mt-1 block w-full max-w-8 rounded-t-sm bg-foreground" style={{ height: `${(day.count / most) * 5}rem` }} />}
          </span>
          <span className="mt-1 text-center leading-4 text-muted-foreground" aria-hidden="true">{day.label}</span>
        </li>
      ))}
    </ol>
  );
}
