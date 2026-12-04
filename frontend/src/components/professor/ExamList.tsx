import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import OverflowMenu from "./OverflowMenu";

export type ExamCardData = {
  id: string;
  title: string;
  course: string | null;
  icon?: string | null;
  status: string;
  question_count: number;
  submission_count: number;
  in_progress_count: number;
  flagged_count: number;
  awaiting_grading_count?: number;
  submitted_student_count?: number;
  roster_count?: number;
};

type Filter = "all" | "awaiting" | "published" | "draft";
type Pending = { exam: ExamCardData; action: "unpublish" | "delete" } | null;

function errorText(data: { detail?: unknown } | null, fallback: string) {
  const detail = data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.map(item => typeof item === "string" ? item : item?.msg ?? "").filter(Boolean).join("; ") || fallback;
  return fallback;
}

function progressLine(exam: ExamCardData) {
  const roster = exam.roster_count ?? 0;
  const submitted = exam.submitted_student_count ?? exam.submission_count;
  const awaiting = exam.awaiting_grading_count ?? 0;
  if (exam.status !== "published") {
    const missing = [exam.question_count === 0 && "no questions yet", roster === 0 && "no roster yet"].filter(Boolean);
    return <>Setup: {exam.question_count} question{exam.question_count === 1 ? "" : "s"} · {roster} student{roster === 1 ? "" : "s"}
      {missing.length > 0 && <> · <strong>{missing.join(", ")}</strong></>}</>;
  }
  const parts = [`${submitted}${roster ? ` of ${roster}` : ""} submitted`];
  if (exam.in_progress_count) parts.push(`${exam.in_progress_count} in progress`);
  if (exam.flagged_count) parts.push(`${exam.flagged_count} flagged`);
  return <>{awaiting > 0 && <><strong>{awaiting} to review</strong> · </>}{parts.join(" · ")}</>;
}

/** The professor's exams as cards, with status tabs and a search. View submissions is the main action,
 *  Manage the second; publishing changes and deleting sit in a menu and ask first. */
export default function ExamList({ exams, onChanged, label = "Your examinations" }: {
  exams: ExamCardData[];
  onChanged: () => Promise<void> | void;
  label?: string;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (pending) { if (!dialog.current?.open) dialog.current?.showModal?.(); }
    else dialog.current?.close?.();
  }, [pending]);

  const counts: Record<Filter, number> = {
    all: exams.length,
    awaiting: exams.filter(exam => (exam.awaiting_grading_count ?? 0) > 0).length,
    published: exams.filter(exam => exam.status === "published").length,
    draft: exams.filter(exam => exam.status !== "published").length,
  };
  const needle = query.trim().toLowerCase();
  const visible = exams
    .filter(exam => filter === "all" ? true : filter === "awaiting" ? (exam.awaiting_grading_count ?? 0) > 0
      : filter === "published" ? exam.status === "published" : exam.status !== "published")
    .filter(exam => !needle || [exam.title, exam.course].some(value => value?.toLowerCase().includes(needle)));

  async function run(exam: ExamCardData, action: "publish" | "unpublish" | "delete") {
    setBusy(true); setError("");
    try {
      const response = await fetch(action === "delete" ? `/api/exam/templates/${encodeURIComponent(exam.id)}`
        : `/api/exam/templates/${encodeURIComponent(exam.id)}/${action}`,
        { method: action === "delete" ? "DELETE" : "POST", credentials: "include" });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorText(data, `Unable to ${action} this exam.`));
      setPending(null);
      await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : `Unable to ${action} this exam.`);
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<[Filter, string]> = [["all", "All exams"], ["awaiting", "Needs review"], ["published", "Published"], ["draft", "Drafts"]];
  return <section aria-label={label}>
    <div className="pr-toolbar" style={{ alignItems: "flex-end", borderBottom: "1px solid var(--oe-border)", marginTop: 24 }}>
      <div className="pr-tabs" role="tablist" aria-label="Filter exams" style={{ margin: 0, border: 0 }}>
        {tabs.map(([key, text]) => <button key={key} type="button" role="tab" className="pr-tab" aria-selected={filter === key}
          onClick={() => setFilter(key)}>{text}<span className="pr-count">{counts[key]}</span></button>)}
      </div>
      <label className="pr-search" style={{ marginBottom: 8 }}>
        <span className="pr-visually-hidden">Search exams</span>
        <Search size={16} aria-hidden="true" />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search exams or courses" />
      </label>
    </div>
    {error && !pending && <p role="alert" className="pr-alert is-danger" style={{ marginTop: 16 }}>{error}</p>}
    {visible.length === 0 ? <div className="pr-card pr-empty" style={{ marginTop: 20 }}>
      {exams.length === 0 ? <p>No exams yet. Create your first exam to get started.</p>
        : <><p>No exams match {needle ? `“${query.trim()}”` : "this filter"}.</p>
          <button type="button" className="pr-btn is-small" onClick={() => { setFilter("all"); setQuery(""); }}>Show all exams</button></>}
    </div> : <ul className="pr-exam-grid" style={{ listStyle: "none", padding: 0 }}>
      {visible.map(exam => {
        const published = exam.status === "published";
        const manage = `/professor/exams/${encodeURIComponent(exam.id)}`;
        return <li key={exam.id} className={`pr-card pr-exam${published ? "" : " is-draft"}`}>
          <div className="pr-exam-top">
            <span className="pr-exam-icon" aria-hidden="true">{exam.icon || "🎙️"}</span>
            <div style={{ minWidth: 0 }}>
              <h2>{exam.title}</h2>
              <div className="pr-exam-tags">
                {exam.course && <span className="pr-pill is-accent">{exam.course}</span>}
                <span className={`pr-pill ${published ? "is-success" : "is-muted"}`}>{published ? "Published" : "Draft"}</span>
              </div>
            </div>
          </div>
          <p className="pr-exam-stat">{progressLine(exam)}</p>
          <div className="pr-exam-actions">
            {published
              ? <><a className="pr-btn is-primary is-small" href={`${manage}/submissions`}>View submissions</a>
                  <a className="pr-btn is-small" href={manage}>Manage</a></>
              : <a className="pr-btn is-primary is-small" href={manage}>Finish setup</a>}
            <OverflowMenu label={`More for ${exam.title}`} items={[
              ...(published ? [{ label: "Unpublish…", onSelect: () => setPending({ exam, action: "unpublish" }) }]
                : [{ label: "Publish", onSelect: () => void run(exam, "publish") },
                   { label: "View submissions", href: `${manage}/submissions` }]),
              { label: "Delete exam…", danger: true, onSelect: () => setPending({ exam, action: "delete" }) },
            ]} />
          </div>
        </li>;
      })}
    </ul>}

    <dialog ref={dialog} className="pr-dialog" aria-labelledby="exam-confirm-title" onClose={() => { setPending(null); setError(""); }}>
      {pending && <>
        <h2 id="exam-confirm-title">{pending.action === "delete" ? `Delete “${pending.exam.title}”?` : `Unpublish “${pending.exam.title}”?`}</h2>
        <p>{pending.action === "delete"
          ? "This cannot be undone. Exams that students have taken cannot be deleted."
          : "Students will no longer see this exam. Attempts already submitted are kept, and you can publish it again."}</p>
        {error && <p role="alert" className="pr-alert is-danger">{error}</p>}
        <div className="pr-actions">
          <button type="button" className="pr-btn" onClick={() => setPending(null)} disabled={busy}>Cancel</button>
          <button type="button" className={`pr-btn ${pending.action === "delete" ? "is-danger" : "is-primary"}`} disabled={busy}
            onClick={() => void run(pending.exam, pending.action)}>{busy ? "Working…" : pending.action === "delete" ? "Delete exam" : "Unpublish"}</button>
        </div>
      </>}
    </dialog>
  </section>;
}
