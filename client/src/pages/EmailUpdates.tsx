import { priorities, priority, ranked } from "../services/inbox";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../hooks/useApi";
import { errorMessage } from "../services/api";
import { invalidateUserQueries } from "../services/queryCache";
import GmailLabelGuide from "../components/GmailLabelGuide";
import EventForm from "../components/events/EventForm";
import type { Application, Page, Status } from "../types";

type EmailItem = {
  id: string;
  account: string;
  threadId: string;
  sender: string;
  subject: string;
  receivedAt: string;
  category: string;
  applicationId: string | null;
};

type Inbox = {
  connection: {
    discovery: boolean;
    account: string;
    lastSyncedAt: string | null;
  } | null;
  pending: number;
  items: EmailItem[];
};

const suggestedStatuses: Record<string, Status | undefined> = {
  OA: "OA",
  Interview: "Interview",
  Rejection: "Reject",
  Offer: "Offer",
};

export default function EmailUpdates() {
  const api = useApi();
  const qc = useQueryClient();
  const key = ["email-updates", api.userId];
  const inbox = useQuery({
    queryKey: key,
    queryFn: () => api.get<Inbox>("/email-updates"),
  });
  const [callback, setCallback] = useState(() => {
    const params = new URLSearchParams(location.search);
    return {
      code: params.get("code"),
      state: params.get("state"),
      denied: params.has("error"),
    };
  });
  const [syncResult, setSyncResult] = useState("");
  const [item, setItem] = useState<EmailItem>();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [statusChange, setStatusChange] = useState(false);
  const [event, setEvent] = useState<{
    application: Application;
    category: "OA" | "Interview" | "Other";
  }>();
  const applications = useQuery({
    queryKey: ["email-applications", api.userId, search],
    enabled: Boolean(item),
    queryFn: () =>
      api.get<Page<Application>>("/applications", { search, pageSize: 10 }),
  });
  const application = useQuery({
    queryKey: ["email-application", api.userId, selected],
    enabled: Boolean(selected),
    queryFn: () =>
      api.get<Application>(`/applications/${encodeURIComponent(selected)}`),
  });
  const action = useMutation({
    mutationFn: async (
      operation:
        | "connect"
        | "callback"
        | "disconnect"
        | "sync"
        | "dismiss"
        | "link"
        | "schedule",
    ) => {
      if (operation === "connect") {
        location.assign(
          (await api.post<{ url: string }>("/email-updates/connect", {})).url,
        );
      } else if (operation === "callback") {
        await api.post("/email-updates/callback", callback);
        history.replaceState(history.state, "", location.pathname);
        setCallback({ code: null, state: null, denied: false });
        void qc.invalidateQueries({ queryKey: ["gmail-refresh", api.userId] });
      } else if (operation === "disconnect") {
        await api.remove("/email-updates/connection");
        setSyncResult("");
      } else if (operation === "sync") {
        const { imported, hasMore } = await api.post<{
          imported: number;
          hasMore: boolean;
        }>("/email-updates/sync", {});
        setSyncResult(
          `Imported ${imported} new ${imported === 1 ? "message" : "messages"}.${hasMore ? " Sync again for more." : ""}`,
        );
      } else if (item) {
        const chosen = application.data;
        const status = suggestedStatuses[item.category];
        await api.patch(
          `/email-updates/${item.id}`,
          operation === "dismiss"
            ? { action: "dismiss" }
            : {
                action: "link",
                applicationId: chosen?.id,
                statusChange:
                  statusChange && status
                    ? { from: chosen?.status, to: status }
                    : undefined,
              },
        );
        if (
          operation === "schedule" &&
          chosen &&
          (item.category === "OA" ||
            item.category === "Interview" ||
            item.category === "Documents requested")
        )
          setEvent({
            application: chosen,
            category:
              item.category === "Documents requested" ? "Other" : item.category,
          });
        setItem(undefined);
      }
    },
    onSuccess: async (_, operation) => {
      if (operation === "sync" || operation === "disconnect")
        qc.setQueryData(["gmail-refresh", api.userId], { skipped: false });
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({
        queryKey: ["email-update-count", api.userId],
      });
      await invalidateUserQueries(qc, api.userId, [
        "dashboard",
        "applications",
        "application",
      ]);
    },
    onError: () => {
      setStatusChange(false);
      if (selected) void application.refetch();
    },
  });

  const started = useRef(false);
  useEffect(() => {
    if (api.userId && callback.code && callback.state && !started.current) {
      started.current = true;
      history.replaceState(history.state, "", location.pathname);
      action.mutate("callback");
    }
  }, [action, callback, api.userId]);
  const discovery = useMutation({
    mutationFn: async (enabled: boolean) => {
      await api.post("/email-updates/discovery", {
        account: inbox.data?.connection?.account,
        enabled,
      });
      await inbox.refetch();
      action.mutate("sync");
    },
  });
  const [filter, setFilter] = useState("All");
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState(15);
  const messages = ranked(inbox.data?.items).filter((m) =>
    (m.subject + " " + m.sender + " " + m.category)
      .toLowerCase()
      .includes(term.trim().toLowerCase()),
  );
  const visible = messages.filter(
    (m) => filter === "All" || priority(m) === filter,
  );
  const connection = inbox.data?.connection;
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || !location.hash.startsWith("#message-")) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) {
      jumped.current = true;
      target.querySelector("button")?.focus();
      target.scrollIntoView({ block: "center" });
    }
  }, [inbox.data]);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Email updates</h1>
          <p>Review recruiting messages before updating your applications.</p>
        </div>
        <Link to="/dashboard">Back to Overview</Link>
      </div>
      <section className="card gmail-settings">
        {!connection && (
          <p>
            Google grants read-only mailbox access. Careerpath starts with the
            Careerpath label and saves sender, subject, date and review details.
          </p>
        )}
        {callback.denied && (
          <p role="alert">
            Gmail access was declined. Connect Gmail to try again.
          </p>
        )}
        {callback.code && callback.state ? (
          <button
            disabled={action.isPending}
            onClick={() => action.mutate("connect")}
          >
            {action.isPending ? "Connecting Gmail…" : "Retry connection"}
          </button>
        ) : connection ? (
          <div className="mail-tools">
            <div>
              <strong>{connection.account}</strong>
              <p className="muted">
                {connection?.discovery
                  ? "Recruiting search"
                  : "Careerpath label only"}{" "}
                ·{" "}
                {connection.lastSyncedAt
                  ? "Last synced " +
                    new Date(connection.lastSyncedAt).toLocaleString(
                      undefined,
                      { dateStyle: "medium", timeStyle: "short" },
                    )
                  : "Ready to sync"}
              </p>
            </div>
            <div className="actions">
              <button
                className="primary"
                disabled={action.isPending || discovery.isPending}
                onClick={() => {
                  setSyncResult("");
                  action.mutate("sync");
                }}
              >
                {action.isPending && action.variables === "sync"
                  ? "Syncing…"
                  : "Sync now"}
              </button>
            </div>
          </div>
        ) : (
          <button
            disabled={inbox.isPending || action.isPending}
            onClick={() => action.mutate("connect")}
          >
            Connect Gmail
          </button>
        )}
        {connection && !callback.code && (
          <>
            <label className="mail-scope">
              <input
                type="checkbox"
                disabled={discovery.isPending || action.isPending}
                checked={!!connection.discovery}
                onChange={(e) => {
                  setSyncResult("");
                  discovery.mutate(e.target.checked);
                }}
              />
              Search beyond the Careerpath label for recruiting emails
            </label>
            <p className="muted">
              Uses sender, subject and snippets from the last 30 days. Syncs
              every 15 minutes while active and daily when scheduled.
            </p>
            {discovery.isError && (
              <p role="alert">
                Could not change discovery. Refresh and try again.
              </p>
            )}
            <details>
              <summary>Gmail settings &amp; privacy</summary>
              <p>
                Google grants read-only mailbox access. Careerpath saves sender,
                subject, date and review details. Reconnecting resets sync to
                the Careerpath label.
              </p>
              {!connection.discovery && (
                <GmailLabelGuide account={connection.account} />
              )}
              <div className="actions">
                <button
                  disabled={discovery.isPending || action.isPending}
                  onClick={() => action.mutate("connect")}
                >
                  Reconnect Gmail
                </button>
                <button
                  disabled={discovery.isPending || action.isPending}
                  onClick={() => action.mutate("disconnect")}
                >
                  Disconnect Gmail
                </button>
              </div>
            </details>
          </>
        )}
        {syncResult && <p role="status">{syncResult}</p>}
        {action.error && <p role="alert">{errorMessage(action.error)}</p>}
        {inbox.error && <p role="alert">{errorMessage(inbox.error)}</p>}
      </section>
      <section className="card">
        <div className="mail-tools">
          <h2>Pending review {inbox.data ? `(${inbox.data.pending})` : ""}</h2>
          <input
            type="search"
            aria-label="Search pending email"
            placeholder="Search subject, sender or category"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setLimit(15);
            }}
          />
        </div>
        <div
          className="mail-filters"
          role="group"
          aria-label="Message priority"
        >
          {["All", ...priorities].map((label) => (
            <button
              key={label}
              aria-pressed={filter === label}
              onClick={() => {
                setFilter(label);
                setLimit(15);
              }}
            >
              {label}{" "}
              <span>
                {label === "All"
                  ? messages.length
                  : messages.filter((m) => priority(m) === label).length}
              </span>
            </button>
          ))}
        </div>
        {inbox.data && !visible.length && (
          <p role="status">
            {!inbox.data.pending
              ? "No emails waiting for review."
              : "No messages match this search and priority."}
          </p>
        )}
        <ul className="timeline mail-list">
          {visible.slice(0, limit).map((email) => (
            <li
              key={email.id}
              id={"message-" + email.id}
              data-open={item?.id === email.id}
            >
              <div>
                <span className="mail-tag" data-tier={priority(email)}>
                  {priority(email)}
                </span>
                <strong>{email.subject || "(No subject)"}</strong>
                <p>
                  {email.category} · {email.sender} ·{" "}
                  {new Date(email.receivedAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}{" "}
                  {email.applicationId ? "· Suggested match available" : ""}
                </p>
                <div className="actions">
                  <a
                    href={`https://mail.google.com/mail/u/${encodeURIComponent(email.account)}/#all/${encodeURIComponent(email.threadId)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in Gmail
                  </a>
                  <button
                    disabled={action.isPending}
                    onClick={() => {
                      action.reset();
                      setItem(item?.id === email.id ? undefined : email);
                      setSearch("");
                      setSelected(email.applicationId ?? "");
                      setStatusChange(false);
                    }}
                  >
                    {item?.id === email.id ? "Close review" : "Review"}
                  </button>
                </div>
                {item?.id === email.id && (
                  <>
                    <label>
                      Search applications
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                    <label>
                      Application
                      <select
                        value={selected}
                        onChange={(e) => {
                          setSelected(e.target.value);
                          setStatusChange(false);
                        }}
                      >
                        <option value="">Choose an application</option>
                        {application.data &&
                          !applications.data?.items.some(
                            ({ id }) => id === application.data?.id,
                          ) && (
                            <option value={application.data.id}>
                              {application.data.company} ·{" "}
                              {application.data.role}
                            </option>
                          )}
                        {applications.data?.items.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.company} · {choice.role}
                          </option>
                        ))}
                      </select>
                    </label>
                    {application.data && suggestedStatuses[item.category] && (
                      <label className="inline-label">
                        <input
                          type="checkbox"
                          checked={statusChange}
                          onChange={(e) => setStatusChange(e.target.checked)}
                        />
                        Change status from {application.data.status} to{" "}
                        {suggestedStatuses[item.category]}
                      </label>
                    )}
                    <div className="actions">
                      <button
                        disabled={!application.data || action.isPending}
                        onClick={() => action.mutate("link")}
                      >
                        Link to application
                      </button>
                      {(item.category === "OA" ||
                        item.category === "Interview" ||
                        item.category === "Documents requested") && (
                        <button
                          disabled={!application.data || action.isPending}
                          onClick={() => action.mutate("schedule")}
                        >
                          Link and schedule
                        </button>
                      )}
                      <Link to="/applications?new=1">Add application</Link>
                      <button
                        disabled={action.isPending}
                        onClick={() => action.mutate("dismiss")}
                      >
                        Dismiss
                      </button>
                    </div>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        {visible.length > limit && (
          <button onClick={() => setLimit(limit + 15)}>
            Show more ({visible.length - limit} remaining)
          </button>
        )}
      </section>
      {event && (
        <EventForm
          application={event.application}
          category={event.category}
          onClose={() => setEvent(undefined)}
        />
      )}
    </>
  );
}
