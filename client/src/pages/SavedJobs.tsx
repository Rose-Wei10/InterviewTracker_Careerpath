import { formatInTimeZone } from "date-fns-tz";
const format = (date: Date, pattern: string) =>
  formatInTimeZone(
    date,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    pattern,
  );
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../hooks/useApi";
import { Modal, Loading, ErrorState } from "../components/ui";
import { errorMessage } from "../services/api";
import type { Resume } from "../types";
import toast from "react-hot-toast";
const fields = {
  company: "Company",
  role: "Position",
  jobLink: "Original job URL",
  employerLink: "Employer application URL",
  nextAction: "Next action",
  deadline: "Deadline",
  blockers: "Missing information or blockers",
  location: "Location",
  salary: "Salary",
  jobDescription: "Job description",
  notes: "Personal notes",
};
type Details = Partial<Record<keyof typeof fields, string>> & {
  stage: string;
  archived: boolean;
  resumeId?: string | null;
  checklist: { label: string; done: boolean; url: string }[];
};
type Job = { id: string; updatedAt: string; details: Details };
export function useJobs() {
  const api = useApi();
  return useQuery({
    queryKey: ["saved-jobs", api.userId],
    queryFn: () => api.get<Job[]>("/saved-jobs"),
    select: (rows) =>
      [...rows].sort((a, b) =>
        (a.details.deadline || "9999").localeCompare(
          b.details.deadline || "9999",
        ),
      ),
  });
}
export function Deadlines({ date }: { date: string }) {
  const jobs = useJobs();
  return (
    <>
      {jobs.data
        ?.filter((j) => !j.details.archived && j.details.deadline === date)
        .map((j) => (
          <Link
            className="calendar-event due-job"
            key={j.id}
            to={"/applications?view=finish&job=" + j.id}
          >
            Apply by · {j.details.company}
          </Link>
        ))}
    </>
  );
}
export function Queue({ compact = false }: { compact?: boolean }) {
  const jobs = useJobs(),
    [params, set] = useSearchParams(),
    [search, find] = useState(""),
    archived = !compact && params.has("archived");
  const rows = (jobs.data || []).filter(
    ({ details: d }) =>
      d.archived === archived &&
      [d.company, d.role, d.nextAction, d.blockers]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const current = jobs.data?.find((j) => j.id === params.get("job"));
  const page = compact
    ? 1
    : Math.min(Number(params.get("p")) || 1, Math.ceil(rows.length / 10) || 1);
  function param(k: string, v: string) {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    set(p);
  }
  return (
    <section className="card queue">
      <div className="section-heading">
        <h2>
          {compact
            ? "Continue applying"
            : archived
              ? "Archived jobs"
              : "To finish"}{" "}
          <span className="count">{rows.length}</span>
        </h2>
        {compact ? (
          <Link to="/applications?view=finish">View all →</Link>
        ) : (
          <button onClick={() => param("archived", archived ? "" : "1")}>
            {archived ? "Active jobs" : "Archived jobs"}
          </button>
        )}
      </div>
      {!compact && (
        <input
          type="search"
          aria-label="Find unfinished jobs"
          placeholder="Search jobs or next steps"
          value={search}
          onChange={(e) => {
            find(e.target.value);
            param("p", "");
          }}
        />
      )}
      {jobs.isPending ? (
        <Loading />
      ) : jobs.isError ? (
        <ErrorState error={jobs.error} retry={() => jobs.refetch()} />
      ) : !rows.length ? (
        <p className="muted">
          {search || archived
            ? "No matching jobs."
            : "Save a job here or from Apply Kit to pick it up later."}
        </p>
      ) : (
        rows
          .slice((page - 1) * 10, compact ? 4 : page * 10)
          .map(({ id, details: d }) => (
            <div className="jobrow" key={id}>
              <div>
                <strong>{d.company}</strong>
                <small>{d.role}</small>
                {(d.nextAction ||
                  d.blockers ||
                  d.checklist.some((i) => !i.done)) && (
                  <span className="jobstate" data-stage={d.stage}>
                    {d.stage}
                  </span>
                )}
              </div>
              <div>
                {d.nextAction ||
                  d.blockers ||
                  d.checklist.find((i) => !i.done)?.label ||
                  d.stage}
                <small>
                  {[
                    d.deadline &&
                      (d.deadline < format(new Date(), "yyyy-MM-dd")
                        ? "Overdue · "
                        : "Due ") +
                        format(new Date(d.deadline + "T12:00:00"), "MMM d"),
                    d.checklist.length
                      ? d.checklist.filter((i) => i.done).length +
                        " of " +
                        d.checklist.length +
                        " done"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </div>
              <Link
                to={
                  "/applications?" +
                  new URLSearchParams({
                    ...Object.fromEntries(compact ? [] : params),
                    view: "finish",
                    job: id,
                  })
                }
              >
                {archived ? "Review" : "Continue"} →
              </Link>
            </div>
          ))
      )}
      {!compact && rows.length > 10 && (
        <div className="actions">
          <button
            disabled={page <= 1}
            onClick={() => param("p", String(page - 1))}
          >
            Previous
          </button>
          {page}
          <button
            disabled={page * 10 >= rows.length}
            onClick={() => param("p", String(page + 1))}
          >
            Next
          </button>
        </div>
      )}
      {!compact && (current || params.get("job") === "new") && (
        <Editor
          key={current?.id}
          job={current}
          close={() => param("job", "")}
        />
      )}
    </section>
  );
}
function Editor({ job, close }: { job?: Job; close: () => void }) {
  const [d, set] = useState<Details>(
      job?.details || { stage: "Saved", archived: false, checklist: [] },
    ),
    api = useApi(),
    qc = useQueryClient();
  const resumes = useQuery({
    queryKey: ["resumes", api.userId],
    queryFn: () => api.get<Resume[]>("/resumes"),
  });
  const [version] = useState(job?.updatedAt),
    [receipt, setReceipt] = useState("");
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [confirmed, confirm] = useState(false),
    [date, dateSet] = useState("");
  function change(p: Partial<Details>) {
    set({ ...d, ...p });
  }
  async function save(archive = false) {
    wait(true);
    fail("");
    try {
      const result = await api.post<{ applicationId?: string }>("/saved-jobs", {
        ...d,
        id: job?.id,
        updatedAt: version,
        submissionEvidence:
          confirmed && receipt
            ? {
                confirmed: true,
                sourceUrl: receipt,
                confirmedAt: new Date().toISOString(),
              }
            : undefined,
        archived: archive ? !d.archived : d.archived,
        confirm: !archive && confirmed,
        appliedDate: date,
      });
      await qc.invalidateQueries({
        predicate: (q) =>
          ["saved-jobs", "applications", "dashboard", "resumes"].includes(
            String(q.queryKey[0]),
          ),
      });
      toast.success(
        result.applicationId ? "Application recorded" : "Job saved",
      );
      close();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  const url = job?.details.employerLink || job?.details.jobLink;
  return (
    <Modal
      title={job ? d.company || "Continue applying" : "Save a job"}
      onClose={close}
    >
      <form
        className="jobform"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {url && (
          <div className="actions wide">
            <a href={url} target="_blank" rel="noreferrer">
              Open employer form ↗
            </a>
            <Link
              to={
                "/analysis?savedJob=" +
                job?.id +
                (job?.details.resumeId
                  ? "&resumeId=" + job.details.resumeId
                  : "")
              }
            >
              Match saved job →
            </Link>
          </div>
        )}
        {Object.entries(fields).map(([k, label]) => {
          const key = k as keyof typeof fields,
            props = {
              value: d[key] || "",
              onChange: (
                e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
              ) => change({ [key]: e.target.value }),
            };
          return (
            <label key={k}>
              {label}
              {["notes", "jobDescription"].includes(k) ? (
                <textarea {...props} />
              ) : (
                <input
                  {...props}
                  required={["company", "role", "jobLink"].includes(k)}
                  type={
                    k.endsWith("Link")
                      ? "url"
                      : k === "deadline"
                        ? "date"
                        : "text"
                  }
                />
              )}
            </label>
          );
        })}
        <label>
          Progress
          <select
            value={d.stage}
            onChange={(e) => change({ stage: e.target.value })}
          >
            {["Saved", "In progress", "Blocked", "Ready to submit"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Résumé
          <select
            value={d.resumeId || ""}
            onChange={(e) => change({ resumeId: e.target.value || null })}
          >
            <option value="">Choose version</option>
            {resumes.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} · v{r.version} · {r.originalName}
              </option>
            ))}
          </select>
        </label>
        <div className="wide">
          <h3>Checklist</h3>
          {d.checklist.map((item, i) => {
            const edit = (p: Partial<typeof item>) =>
              change({
                checklist: d.checklist.map((a, j) =>
                  i === j ? { ...a, ...p } : a,
                ),
              });
            return (
              <div className="checkrow" key={i}>
                <input
                  aria-label={"Complete " + item.label}
                  type="checkbox"
                  checked={item.done}
                  onChange={(e) => edit({ done: e.target.checked })}
                />
                <input
                  aria-label="Task"
                  required
                  placeholder="Task"
                  value={item.label}
                  onChange={(e) => edit({ label: e.target.value })}
                />
                <input
                  aria-label="Supporting link"
                  type="url"
                  placeholder="Optional link"
                  value={item.url}
                  onChange={(e) => edit({ url: e.target.value })}
                />
                {/^https?:\/\//.test(item.url) && (
                  <a href={item.url} target="_blank" rel="noreferrer">
                    Open
                  </a>
                )}
                <button
                  type="button"
                  aria-label={"Remove " + item.label}
                  onClick={() =>
                    change({ checklist: d.checklist.filter((_, j) => i !== j) })
                  }
                >
                  ×
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() =>
              change({
                checklist: [
                  ...d.checklist,
                  { label: "", url: "", done: false },
                ],
              })
            }
          >
            + Add task
          </button>
        </div>
        {job && !d.archived && (
          <label className="wide">
            <span>
              <input
                aria-label="I confirm I submitted this application"
                type="checkbox"
                checked={confirmed}
                onChange={(e) => confirm(e.target.checked)}
              />{" "}
              I confirm I submitted this application
            </span>
            {confirmed && (
              <>
                Applied date
                <input
                  required
                  aria-label="Applied date"
                  type="date"
                  value={date}
                  onChange={(e) => dateSet(e.target.value)}
                />
              </>
            )}
          </label>
        )}
        {confirmed && (
          <label>
            Receipt URL (optional)
            <input
              type="url"
              value={receipt}
              onChange={(e) => setReceipt(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="wide" role="alert">
            {error}
          </p>
        )}
        <div className="actions wide">
          {job && !confirmed && (
            <button type="button" disabled={busy} onClick={() => save(true)}>
              {d.archived ? "Restore" : "Archive"}
            </button>
          )}
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy}>
            {confirmed ? "Record as Applied" : "Save job"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
