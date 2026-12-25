import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Plus } from "lucide-react";
import { ErrorState, Loading, Modal } from "../components/ui";
import { useApi } from "../hooks/useApi";
import { errorMessage } from "../services/api";

type Starter = {
  starterKey: string;
  category: string;
  group: string;
  prompt: string;
  review: boolean;
};
type Entry = {
  id: string;
  starterKey: string | null;
  category: string;
  prompt: string;
  answer: string;
  revision: number;
  updatedAt: string;
};
type Kit = { categories: string[]; starters: Starter[]; entries: Entry[] };
type Draft = {
  kind?: "Skill" | "GPA";
  detail?: string;
  context?: string;
  entry?: Entry;
  starter?: Starter;
  category: string;
  prompt: string;
  answer: string;
};

export default function ApplyKit() {
  const api = useApi(),
    qc = useQueryClient();
  const queryKey = ["apply-kit", api.userId];
  const kit = useQuery({
    queryKey,
    refetchInterval: 60000,
    refetchIntervalInBackground: true,
    queryFn: () => api.get<Kit>("/apply-kit"),
  });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  const [draft, setDraft] = useState<Draft | undefined>(() => {
    const prompt = new URLSearchParams(location.hash.slice(1)).get("question");
    return prompt
      ? { prompt: prompt.slice(0, 300), answer: "", category: "General" }
      : undefined;
  });
  const [remove, setRemove] = useState<Entry>();
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const mutation = useMutation({
    mutationFn: async (input: { draft: Draft } | { remove: Entry }) => {
      if ("remove" in input) {
        await api.remove(
          `/apply-kit/${input.remove.id}?revision=${input.remove.revision}`,
        );
        return;
      }
      const { entry, starter, category, prompt, answer } = input.draft;
      const label = input.draft.kind
        ? [
            input.draft.kind,
            input.draft.detail?.trim(),
            input.draft.context?.trim(),
          ].join(" · ")
        : prompt;
      if (entry)
        await api.patch(
          `/apply-kit/${entry.id}`,
          entry.starterKey
            ? { revision: entry.revision, answer }
            : { revision: entry.revision, category, prompt: label, answer },
        );
      else
        await api.post(
          "/apply-kit",
          starter
            ? { starterKey: starter.starterKey, answer }
            : { category, prompt: label, answer },
        );
    },
    onSuccess: async (_data, input) => {
      await qc.invalidateQueries({ queryKey });
      setNotice("remove" in input ? "Answer removed." : "Answer saved.");
      setDraft(undefined);
      setRemove(undefined);
    },
  });

  const matches = (item: {
    category: string;
    prompt: string;
    answer?: string;
  }) =>
    (filter === "All" || filter === item.category) &&
    search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) =>
        `${item.category} ${item.prompt} ${item.answer ?? ""}`
          .toLowerCase()
          .includes(word),
      );
  const entries = kit.data?.entries ?? [];
  const starters = kit.data?.starters ?? [];
  const saved = entries.filter(matches);
  const available = starters.filter(
    (starter) =>
      matches(starter) &&
      !entries.some((entry) => entry.starterKey === starter.starterKey),
  );
  const starterFor = (entry: Entry) =>
    starters.find(({ starterKey }) => starterKey === entry.starterKey);

  function edit(value?: Entry | Starter) {
    mutation.reset();
    setDraft(
      value && "id" in value
        ? {
            entry: value,
            ...(/^(Skill|GPA) · [^·]+ · [^·]+$/.test(value.prompt)
              ? {
                  kind: value.prompt.startsWith("Skill")
                    ? ("Skill" as const)
                    : ("GPA" as const),
                  detail: value.prompt.split(" · ")[1],
                  context: value.prompt.split(" · ")[2],
                }
              : {}),
            category: value.category,
            prompt: value.prompt,
            answer: value.answer,
          }
        : {
            starter: value,
            category:
              value?.category ?? (filter === "All" ? "General" : filter),
            prompt: value?.prompt ?? "",
            answer: "",
          },
    );
  }
  async function copy(entry: Entry) {
    try {
      await navigator.clipboard.writeText(entry.answer);
      setNotice("Copied to clipboard.");
      setCopied(entry.id);
      window.setTimeout(
        () => setCopied((current) => (current === entry.id ? "" : current)),
        1500,
      );
    } catch {
      setExpanded((current) =>
        current.includes(entry.id) ? current : [...current, entry.id],
      );
      setNotice(
        "Clipboard unavailable. Select the answer text and copy it manually.",
      );
    }
  }

  function exportData() {
    return JSON.stringify({
      format: "careerpath-apply-kit",
      version: 1,
      careerpathOrigin: window.location.origin,
      entries: entries.map(({ starterKey, prompt, answer, updatedAt }) => ({
        starterKey,
        prompt,
        answer,
        ...(/^(Skill|GPA) · /.test(prompt) ? { reviewedAt: updatedAt } : {}),
        review:
          /^(Skill|GPA) · /.test(prompt) ||
          starters.some(
            (starter) => starter.starterKey === starterKey && starter.review,
          ),
      })),
    });
  }
  useEffect(() => {
    function request() {
      if (!kit.data || kit.isError) return;
      window.dispatchEvent(
        new CustomEvent("careerpath-response", {
          detail: JSON.stringify({ owner: api.userId, data: exportData() }),
        }),
      );
    }
    async function saveJob(event: Event) {
      const { owner, job, requestId } = JSON.parse(
        (event as CustomEvent).detail,
      );
      if (!api.userId || owner !== api.userId) return;
      let result;
      try {
        result = await api.post("/saved-jobs", job);
        void qc.invalidateQueries({ queryKey: ["saved-jobs", owner] });
      } catch (e) {
        result = { error: errorMessage(e) };
      }
      window.dispatchEvent(
        new CustomEvent("job-result-" + requestId, {
          detail: JSON.stringify(result),
        }),
      );
    }
    window.addEventListener("careerpath-save-job", saveJob);
    window.addEventListener("careerpath-request", request);
    return () => {
      window.removeEventListener("careerpath-save-job", saveJob);
      window.removeEventListener("careerpath-request", request);
    };
  });
  async function copyAutofillData() {
    try {
      await navigator.clipboard.writeText(exportData());
      setNotice(
        "Autofill data copied. Paste it only into the Careerpath extension.",
      );
    } catch {
      setNotice(
        "Could not copy autofill data. You can still copy individual answers.",
      );
    }
  }

  return (
    <div className="apply-kit">
      <div className="page-heading">
        <div>
          <h1>Apply Kit</h1>
          <p>Save the details and answers you reuse on job applications.</p>
        </div>
        <div className="actions">
          <button
            disabled={!entries.length}
            onClick={() => void copyAutofillData()}
          >
            Copy autofill data
          </button>
          {(["Skill", "GPA"] as const).map((kind) => (
            <button
              key={kind}
              disabled={!kit.data}
              onClick={() => {
                mutation.reset();
                setDraft({
                  kind,
                  category: "Profile",
                  prompt: "",
                  answer: "",
                  context: kind === "Skill" ? "Paid work" : "",
                });
              }}
            >
              Add {kind === "Skill" ? "skill experience" : "GPA"}
            </button>
          ))}
          <button
            className="primary"
            disabled={!kit.data}
            onClick={() => edit()}
          >
            <Plus size={17} /> Add question
          </button>
        </div>
      </div>
      {kit.isPending && <Loading />}
      {kit.isError && (
        <ErrorState error={kit.error} retry={() => kit.refetch()} />
      )}
      {kit.data && (
        <>
          <section className="card">
            <div className="section-heading">
              <h2>Your saved answers</h2>
              <Link to="/resumes">Open Resume Library</Link>
            </div>
            <div className="filters">
              <label>
                Search Apply Kit
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, question or answer"
                />
              </label>
              <label>
                Category
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                >
                  <option>All</option>
                  {kit.data.categories.map((category) => (
                    <option key={category}>{category}</option>
                  ))}
                </select>
              </label>
            </div>
            <p role="status" className="apply-kit-notice">
              {notice}
            </p>
            {!saved.length && (
              <p className="muted">
                {entries.length
                  ? "No saved answers match your filters."
                  : "Start with a question below or add one of your own."}
              </p>
            )}
            {kit.data.categories
              .filter((category) =>
                saved.some((entry) => entry.category === category),
              )
              .map((category) => (
                <section className="apply-kit-group" key={category}>
                  <h3>{category}</h3>
                  {saved
                    .filter((entry) => entry.category === category)
                    .map((entry) => {
                      const long =
                        entry.answer.length > 220 ||
                        entry.answer.split("\n").length > 3;
                      const open = expanded.includes(entry.id);
                      return (
                        <div className="apply-kit-row" key={entry.id}>
                          <div>
                            <strong>{entry.prompt}</strong>
                            {/^(Skill|GPA) · /.test(entry.prompt) && (
                              <p className="muted">
                                Last reviewed{" "}
                                {new Date(entry.updatedAt).toLocaleDateString()}
                              </p>
                            )}
                            {(starterFor(entry)?.review ||
                              /^(Skill|GPA) · /.test(entry.prompt)) && (
                              <span className="badge">
                                Review before pasting
                              </span>
                            )}
                            <p className="apply-kit-answer">
                              {long && !open
                                ? `${entry.answer.slice(0, 200)}…`
                                : entry.answer}
                            </p>
                            {long && (
                              <button
                                aria-expanded={open}
                                aria-label={`${open ? "Show less" : "Show full answer"}: ${entry.prompt}`}
                                onClick={() =>
                                  setExpanded((current) =>
                                    open
                                      ? current.filter((id) => id !== entry.id)
                                      : [...current, entry.id],
                                  )
                                }
                              >
                                {open ? "Show less" : "Show full answer"}
                              </button>
                            )}
                          </div>
                          <div className="actions">
                            <button
                              aria-label={`Copy: ${entry.prompt}`}
                              onClick={() => void copy(entry)}
                            >
                              {copied === entry.id ? (
                                <Check size={15} />
                              ) : (
                                <Copy size={15} />
                              )}
                              {copied === entry.id ? "Copied" : "Copy"}
                            </button>
                            <button
                              aria-label={`Edit: ${entry.prompt}`}
                              onClick={() => edit(entry)}
                            >
                              Edit
                            </button>
                            <button
                              aria-label={`${entry.starterKey ? "Clear" : "Delete"}: ${entry.prompt}`}
                              onClick={() => {
                                mutation.reset();
                                setRemove(entry);
                              }}
                            >
                              {entry.starterKey ? "Clear" : "Delete"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </section>
              ))}
          </section>
          <details className="card">
            <summary>
              <strong>Starter questions</strong>{" "}
              <span className="count">{available.length}</span>
            </summary>
            {!available.length && (
              <p className="muted">
                No unanswered starter questions match your filters.
              </p>
            )}
            {[...new Set(available.map(({ group }) => group))].map((group) => (
              <section className="apply-kit-group" key={group}>
                <h3>{group}</h3>
                {available
                  .filter((starter) => starter.group === group)
                  .map((starter) => (
                    <div className="apply-kit-row" key={starter.starterKey}>
                      <div>
                        {starter.prompt}{" "}
                        {starter.review && (
                          <span className="badge">Review before pasting</span>
                        )}
                      </div>
                      <button
                        aria-label={`Answer: ${starter.prompt}`}
                        onClick={() => edit(starter)}
                      >
                        Answer
                      </button>
                    </div>
                  ))}
              </section>
            ))}
          </details>
        </>
      )}
      {draft && (
        <Modal
          title={
            draft.kind
              ? draft.kind === "Skill"
                ? "Skill experience"
                : "Institution GPA"
              : draft.entry
                ? "Edit answer"
                : draft.starter
                  ? "Save starter answer"
                  : "Add question"
          }
          onClose={() => {
            if (!mutation.isPending) setDraft(undefined);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!mutation.isPending) mutation.mutate({ draft });
            }}
          >
            {draft.kind ? (
              <>
                <label>
                  {draft.kind === "Skill" ? "Skill" : "Institution"}
                  <input
                    required
                    maxLength={120}
                    pattern="[^·]+"
                    value={draft.detail || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, detail: e.target.value })
                    }
                  />
                </label>
                {draft.kind === "Skill" ? (
                  <label>
                    Experience type
                    <select
                      value={draft.context}
                      onChange={(e) =>
                        setDraft({ ...draft, context: e.target.value })
                      }
                    >
                      <option>Paid work</option>
                      <option>Coursework</option>
                      <option>Personal projects</option>
                    </select>
                  </label>
                ) : (
                  <label>
                    Degree
                    <input
                      required
                      maxLength={120}
                      pattern="[^·]+"
                      value={draft.context}
                      onChange={(e) =>
                        setDraft({ ...draft, context: e.target.value })
                      }
                    />
                  </label>
                )}
                <p>Save only confirmed values. Leave unknowns blank.</p>
              </>
            ) : draft.starter || draft.entry?.starterKey ? (
              <p>{draft.prompt}</p>
            ) : (
              <>
                <label>
                  Question
                  <input
                    required
                    maxLength={300}
                    value={draft.prompt}
                    onChange={(e) =>
                      setDraft({ ...draft, prompt: e.target.value })
                    }
                  />
                </label>
                <label>
                  Category
                  <select
                    value={draft.category}
                    onChange={(e) =>
                      setDraft({ ...draft, category: e.target.value })
                    }
                  >
                    {kit.data?.categories.map((category) => (
                      <option key={category}>{category}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              {draft.kind ? (
                <>
                  {draft.kind === "Skill" ? "Confirmed years" : "GPA"}
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={draft.answer}
                    onChange={(e) =>
                      setDraft({ ...draft, answer: e.target.value })
                    }
                  />
                </>
              ) : (
                <>
                  Answer
                  <textarea
                    required
                    rows={6}
                    maxLength={10000}
                    value={draft.answer}
                    onChange={(e) =>
                      setDraft({ ...draft, answer: e.target.value })
                    }
                  />
                </>
              )}
            </label>
            <p className="muted">
              Keep passwords, government IDs and financial details out of saved
              answers.
            </p>
            {mutation.error && (
              <p role="alert">{errorMessage(mutation.error)}</p>
            )}
            <div className="actions">
              <button
                type="button"
                disabled={mutation.isPending}
                onClick={() => setDraft(undefined)}
              >
                Cancel
              </button>
              <button
                className="primary"
                disabled={
                  mutation.isPending ||
                  !draft.answer.trim() ||
                  (!draft.kind
                    ? !draft.prompt.trim()
                    : !draft.detail?.trim() || !draft.context?.trim())
                }
              >
                {mutation.isPending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {remove && (
        <Modal
          compact
          title={remove.starterKey ? "Clear answer?" : "Delete question?"}
          onClose={() => {
            if (!mutation.isPending) setRemove(undefined);
          }}
        >
          <p>{remove.prompt}</p>
          {mutation.error && <p role="alert">{errorMessage(mutation.error)}</p>}
          <div className="actions">
            <button
              disabled={mutation.isPending}
              onClick={() => setRemove(undefined)}
            >
              Cancel
            </button>
            <button
              disabled={mutation.isPending}
              onClick={() => mutation.mutate({ remove })}
            >
              {remove.starterKey ? "Clear answer" : "Delete question"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
