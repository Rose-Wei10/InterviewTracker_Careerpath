import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useUser } from "@clerk/clerk-react";
import { Plus, ArrowUpRight } from "lucide-react";
import { useApi } from "../hooks/useApi";
import type { DashboardData } from "../types";
import { statuses } from "../types";
import StatCards from "../components/dashboard/StatCards";
import FunnelChart from "../components/dashboard/FunnelChart";
import ActivityFeed from "../components/dashboard/ActivityFeed";
import GhostReview from "../components/dashboard/GhostReview";
import EventForm from "../components/events/EventForm";
import EventList from "../components/events/EventList";
import type { CalendarEvent } from "../types";

import { Loading, ErrorState, Empty } from "../components/ui";
export default function Dashboard() {
  const [eventEditing, setEventEditing] = useState<
    CalendarEvent | null | undefined
  >(undefined);
  const api = useApi(),
    { user } = useUser();
  const [range, setRange] = useState("90"),
    [period, setPeriod] = useState<"weekly" | "monthly">("weekly");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const from =
    range === "custom"
      ? custom.from
      : range === "all"
        ? undefined
        : new Date(Date.now() - Number(range) * 86400000)
            .toISOString()
            .slice(0, 10);
  const to =
    range === "custom" && custom.to ? `${custom.to}T23:59:59.999Z` : undefined;
  function applicationUrl(status?: string) {
    const params = new URLSearchParams();
    if (from) params.set("from", from);
    if (range === "custom" && custom.to) params.set("to", custom.to);
    if (status) params.set("status", status);
    return `/applications?${params}`;
  }
  const emailUpdates = useQuery({
    queryKey: ["email-update-count", api.userId],
    queryFn: () => api.get<{ pending: number }>("/email-updates/count"),
  });
  const query = useQuery({
    queryKey: ["dashboard", api.userId, from, to],
    refetchInterval: 60000,
    queryFn: () =>
      api.get<DashboardData>("/dashboard", { from: from || undefined, to }),
  });
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>
            Your job search, at a glance<span className="heading-dot">.</span>
          </h1>
          <p>
            Welcome back{user?.firstName ? `, ${user.firstName}` : ""}. Let’s
            turn opportunities into your next chapter.
          </p>
        </div>
        <div className="actions">
          <Link className="button" to="/email-updates">
            Email updates
            {emailUpdates.data ? ` (${emailUpdates.data.pending})` : ""}
          </Link>
          <button onClick={() => setEventEditing(null)}>
            <Plus size={17} /> Add event
          </button>
          <Link to="/applications?new=1" className="button primary">
            <Plus size={17} /> Add application
          </Link>
        </div>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => query.refetch()} />
      ) : (
        <>
          <div className="section-kicker">
            <h2>Today’s priorities</h2>
            <p>
              What needs attention now · Independent of the analytics date range
            </p>
          </div>
          <div className="below-grid">
            <section className="card">
              <div className="section-heading">
                <h2>
                  Needs attention{" "}
                  <span className="count">{query.data.attentionCount}</span>
                </h2>
              </div>
              <p className="muted">
                Due reminders and overdue unfinished events
              </p>
              <EventList
                items={query.data.attention}
                onEdit={setEventEditing}
                empty="You're all caught up. No event reminders need attention."
              />
              {query.data.attentionCount > query.data.attention.length && (
                <Link to="/calendar?view=attention">
                  View all {query.data.attentionCount} events needing attention
                  →
                </Link>
              )}
            </section>
            <section className="card">
              <div className="section-heading">
                <h2>
                  Upcoming events{" "}
                  <span className="count">{query.data.upcomingCount}</span>
                </h2>
                <Link to="/calendar">View calendar →</Link>
              </div>
              <p className="muted">Your next seven days</p>
              <EventList items={query.data.upcoming} onEdit={setEventEditing} />
            </section>
            <section className="card">
              <h2>Recruiting inbox</h2>
              <p>
                Check interview requests, assessment deadlines and missing
                documents.
              </p>
              <Link to="/email-updates">
                Review messages ({emailUpdates.data?.pending ?? 0}) →
              </Link>
            </section>
            <GhostReview count={query.data.ghostCount} />
          </div>
          <div className="section-heading overview-heading">
            <h2>Application analytics</h2>
            <label className="inline-label">
              Date range{" "}
              <select value={range} onChange={(e) => setRange(e.target.value)}>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
                <option value="365">Last year</option>
                <option value="all">All time</option>
                <option value="custom">Custom dates</option>
              </select>
            </label>
          </div>
          {range === "custom" && (
            <div className="filters">
              <label>
                From
                <input
                  type="date"
                  value={custom.from}
                  onChange={(e) =>
                    setCustom({ ...custom, from: e.target.value })
                  }
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={custom.to}
                  onChange={(e) => setCustom({ ...custom, to: e.target.value })}
                />
              </label>
            </div>
          )}

          <StatCards data={query.data} applicationUrl={applicationUrl} />
          <div className="chart-grid dashboard-charts">
            <section className="card">
              <div className="section-heading">
                <div>
                  <h2>Your application funnel</h2>
                  <p className="muted">Current stage distribution</p>
                </div>
                <ArrowUpRight size={18} />
              </div>
              <div className="funnel-layout">
                <div className="funnel-illustration" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <div className="funnel">
                  {statuses.map((s) => (
                    <Link
                      className="funnel-row"
                      key={s}
                      to={applicationUrl(s)}
                      aria-label={`${s}: ${query.data.counts[s]} applications`}
                    >
                      <span>{s}</span>
                      <div className="funnel-track">
                        <div
                          className={`funnel-bar status-${s.replace(" ", "-")}`}
                          style={{
                            width: `${query.data.total ? (100 * query.data.counts[s]) / query.data.total : 0}%`,
                          }}
                        />
                      </div>
                      <strong>{query.data.counts[s]}</strong>
                    </Link>
                  ))}
                </div>
              </div>
              <p className="fine-print">
                {query.data.rateLabel}. Rejections after interviews cannot be
                inferred from current status alone.
              </p>
            </section>
            <ActivityFeed data={query.data.recent.slice(0, 4)} />
            <section className="card">
              <div className="section-heading">
                <div>
                  <h2>Application activity</h2>
                  <p className="muted">Small steps. Steady progress.</p>
                </div>
                <select
                  aria-label="Trend period"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value as typeof period)}
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              {query.data[period].length ? (
                <FunnelChart data={query.data[period]} />
              ) : (
                <Empty>No applications in this date range.</Empty>
              )}
            </section>
          </div>
          <details className="card">
            <summary>Search insights · Response rates</summary>
            <p>
              Current status counts, including rejections. Source is the saved
              link domain.
            </p>
            {query.data.insights?.map((i) => (
              <p key={i.topic + i.name} style={{ overflowWrap: "anywhere" }}>
                {i.topic} · {i.name} —{" "}
                <strong>{Math.round((100 * i.responses) / i.total)}%</strong> (
                {i.responses} of {i.total})
              </p>
            ))}
          </details>
        </>
      )}
      {eventEditing !== undefined && (
        <EventForm
          event={eventEditing ?? undefined}
          onClose={() => setEventEditing(undefined)}
        />
      )}
    </>
  );
}
