import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, Check, Download, LoaderCircle, RefreshCw, Search, Video } from "lucide-react";
import ProfessorHeader from "../../components/professor/ProfessorHeader";
import DownloadAllButton from '../../components/professor/DownloadAllButton';
import OverflowMenu from "../../components/professor/OverflowMenu";
import { recordingLabels } from '../student/examRecording';
import type { RecordingStatus } from '../student/examRecording';

type StudentProgress = {
  student_id: string;
  student_name: string;
  email: string;
  eid: string | null;
  session_id: string | null;
  status: string | null;
  started_at: string | null;
  ended_at: string | null;
  allowed_seconds: number | null;
  elapsed_seconds: number | null;
  remaining_seconds: number | null;
  server_now: string | null;
  developer_demo?: boolean;
  identity_check_completed?: boolean;
  identity_review_required?: boolean;
  identity_verification_attempts?: number;
  face_check_attempt_count?: number;
  face_check_help_required?: boolean;
  video_recording_status?: RecordingStatus | null;
};

function formatDate(value: string | null) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—";

  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;

  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

type StudentReport = {
  session?: { video_file_ref?: string | null };
  interactions?: {
    sequence_num: number;
    question_text?: string | null;
    student_answer_transcript?: string | null;
  }[];
  grades?: {
    rubric_criterion: string;
    max_score: number;
    model_suggested_score?: number | null;
    score?: number | null;
    professor_notes?: string | null;
  }[];
};

function downloadRosterFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function getStudentReport(sessionId: string): Promise<StudentReport> {
  const response = await fetch(
    `/api/exam/${encodeURIComponent(sessionId)}/report`,
    { credentials: "include" },
  );

  if (!response.ok) {
    throw new Error(`Unable to retrieve student report (${response.status}).`);
  }

  return await response.json() as StudentReport;
}

async function downloadStudentTranscript(sessionId: string) {
  try {
    const report = await getStudentReport(sessionId);
    const content = (report.interactions || []).map(item => [
      `Question ${item.sequence_num}`,
      item.question_text || "Question unavailable",
      "Student answer:",
      item.student_answer_transcript || "No transcript saved.",
      "",
    ].join("\n")).join("\n");

    downloadRosterFile(
      `exam-transcript-${sessionId}.txt`,
      content || "No transcripts available.",
    );
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Transcript download failed.");
  }
}

async function downloadStudentGrade(sessionId: string) {
  try {
    const report = await getStudentReport(sessionId);
    const content = (report.grades || []).map(grade => [
      `Criterion: ${grade.rubric_criterion}`,
      `Recommended score: ${grade.model_suggested_score ?? "Not available"}`,
      `Maximum score: ${grade.max_score}`,
      `Professor-confirmed score: ${grade.score ?? "Not confirmed"}`,
      `AI rationale: ${grade.professor_notes || "None provided"}`,
      "",
    ].join("\n")).join("\n");

    downloadRosterFile(
      `recommended-grades-${sessionId}.txt`,
      content || "No recommended grades have been generated.",
    );
  } catch (error) {
    window.alert(error instanceof Error ? error.message : "Grade download failed.");
  }
}


const REVIEWABLE = ["pending_grading", "flagged", "graded"];

type Tab = "all" | "awaiting" | "in_progress" | "not_started" | "graded" | "attention";

function notStarted(student: StudentProgress) { return !student.session_id || !student.status; }
function reviewable(student: StudentProgress) {
  return !!student.session_id && !student.developer_demo && REVIEWABLE.includes(student.status ?? "");
}
function photoProblem(student: StudentProgress) {
  return student.identity_review_required === true || student.face_check_help_required === true;
}
function recordingProblem(student: StudentProgress) {
  return reviewable(student) && !!student.video_recording_status && student.video_recording_status !== "completed";
}
function needsAttention(student: StudentProgress) {
  return !student.developer_demo && (student.status === "flagged" || student.status === "abandoned"
    || photoProblem(student) || recordingProblem(student));
}

function statusPill(student: StudentProgress) {
  if (student.developer_demo) return <span className="pr-pill is-dashed">Demo · no grading</span>;
  if (notStarted(student)) return <span className="pr-pill is-muted">Not started</span>;
  switch (student.status) {
    case "in_progress": return <span className="pr-pill is-info">In progress</span>;
    case "pending_grading": return <span className="pr-pill is-warning">Awaiting review</span>;
    case "graded": return <span className="pr-pill is-success">Graded</span>;
    case "flagged": return <span className="pr-pill is-danger">Flagged</span>;
    case "abandoned": return <span className="pr-pill is-muted">Abandoned</span>;
    default: return <span className="pr-pill is-muted">{student.status!.replaceAll("_", " ")}</span>;
  }
}

/** The photo check, in the same words the old Photo comparison column used. */
function photoCheck(student: StudentProgress) {
  if (!student.session_id) {
    if (student.face_check_help_required) return { tone: "bad", text: `Photo check blocked · ${student.face_check_attempt_count ?? 3} failed matches; needs your help` };
    if ((student.face_check_attempt_count ?? 0) > 0) {
      const count = student.face_check_attempt_count!;
      return { tone: "warn", text: `${count} photo attempt${count === 1 ? "" : "s"} · not verified` };
    }
    return null;
  }
  if (student.identity_review_required && student.identity_check_completed === false && student.identity_verification_attempts === 0)
    return { tone: "warn", text: "Photo check skipped for testing" };
  if (student.identity_review_required) return student.identity_check_completed === false
    ? { tone: "bad", text: "Identity unverified · review required" }
    : { tone: "bad", text: `Identity review · ${student.identity_verification_attempts ?? 3} failed matches` };
  if (student.identity_check_completed) return { tone: "ok", text: "Photo matched" };
  return { tone: "muted", text: "No photo-check record" };
}

function recordingCheck(student: StudentProgress) {
  const status = student.video_recording_status;
  if (!student.session_id || !status) return null;
  if (status === "completed") return { tone: "ok", text: "Recorded" };
  if (status === "recording") return { tone: "live", text: "Recording now" };
  if (["initializing", "finishing", "awaiting_recording", "awaiting_consent", "not_required"].includes(status))
    return { tone: "muted", text: recordingLabels[status] };
  if (status === "expired") return { tone: "muted", text: "Recording expired" };
  return { tone: reviewable(student) ? "warn" : "muted", text: recordingLabels[status] ?? "Recording incomplete" };
}

function Check1({ check }: { check: { tone: string; text: string } | null }) {
  if (!check) return null;
  const icon = check.tone === "ok" ? <Check size={16} strokeWidth={2.5} aria-hidden="true" />
    : check.tone === "warn" || check.tone === "bad" ? <AlertTriangle size={16} aria-hidden="true" /> : null;
  return <span className={`pr-check ${check.tone === "muted" ? "pr-muted" : `is-${check.tone}`}`}>{icon}{check.text}</span>;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join("") || "?";
}

function timeOnly(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function submitted(student: StudentProgress) {
  if (notStarted(student)) return <span className="pr-muted">—</span>;
  const span = `Started ${formatDate(student.started_at)}${student.ended_at ? ` · Completed ${formatDate(student.ended_at)}` : ""}`;
  if (student.status === "in_progress") {
    const left = student.remaining_seconds !== null && student.remaining_seconds !== undefined
      ? ` · ${formatDuration(student.remaining_seconds)} left` : "";
    return <span title={span}>Started {timeOnly(student.started_at)}<span className="pr-muted"> · {formatDuration(student.elapsed_seconds)} so far{left}</span></span>;
  }
  return <span title={span}>{formatDate(student.ended_at ?? student.started_at)}<span className="pr-muted"> · {formatDuration(student.elapsed_seconds)}</span></span>;
}

export default function ExamSubmissions() {
  const examId = window.location.pathname
    .split("/")
    .filter(Boolean)
    .at(-2);

  const [students, setStudents] = useState<StudentProgress[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [exam, setExam] = useState<{ title: string; course: string | null; status?: string } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/professor/exams", { credentials: "include" })
      .then(response => response.ok ? response.json() : [])
      .then((list: Array<{ id: string; title: string; course?: string | null; status?: string }>) => {
        const found = Array.isArray(list) ? list.find(item => item.id === examId) : undefined;
        if (alive && found) setExam({ title: found.title, course: found.course ?? null, status: found.status });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [examId]);

  const loadProgress = useCallback(async (manual = false) => {
    if (!examId) {
      setError("The exam ID is missing from the page URL.");
      setLoading(false);
      return;
    }
    if (manual) setRefreshing(true); else setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/exam/templates/${encodeURIComponent(examId)}/progress`,
        { credentials: "include" },
      );
      if (!response.ok) {
        let message = "Unable to load exam progress.";
        try {
          const body = await response.json();
          message = typeof body.detail === "string" ? body.detail : JSON.stringify(body);
        } catch {
          // Keep the fallback message if the response isn't JSON.
        }
        throw new Error(`Request failed (${response.status} ${response.statusText}): ${message}`);
      }
      const data: unknown = await response.json();
      if (!Array.isArray(data)) throw new Error("The server returned an unexpected progress response.");
      setStudents(data as StudentProgress[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "An unexpected error occurred while loading progress.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [examId]);

  useEffect(() => { void loadProgress(); }, [loadProgress]);

  const counts = useMemo(() => ({
    all: students.length,
    awaiting: students.filter(s => s.status === "pending_grading" && !s.developer_demo).length,
    in_progress: students.filter(s => s.status === "in_progress").length,
    not_started: students.filter(notStarted).length,
    graded: students.filter(s => s.status === "graded").length,
    attention: students.filter(needsAttention).length,
    demos: students.filter(s => s.developer_demo === true).length,
    started: students.filter(s => !notStarted(s) && !s.developer_demo).length,
  }), [students]);

  const needle = query.trim().toLowerCase();
  const visible = students.filter(s => tab === "all" ? true
    : tab === "awaiting" ? s.status === "pending_grading" && !s.developer_demo
    : tab === "in_progress" ? s.status === "in_progress"
    : tab === "not_started" ? notStarted(s)
    : tab === "graded" ? s.status === "graded"
    : needsAttention(s))
    .filter(s => !needle || [s.student_name, s.eid, s.email].some(value => value?.toLowerCase().includes(needle)));

  const tabs: Array<[Tab, string]> = [["all", "All students"], ["awaiting", "Awaiting review"], ["in_progress", "In progress"],
    ["not_started", "Not started"], ["graded", "Graded"], ["attention", "Needs attention"]];
  const anySubmitted = students.some(reviewable);

  return (
    <div className="pr-page professor-progress-page">
      <ProfessorHeader current="exams" />
      <main className="pr-main">
        <nav aria-label="Breadcrumb"><ol className="pr-crumbs">
          <li><a href="/professor/exams">My Exams</a></li>
          <li>{exam?.title ?? "Exam"}</li>
          <li aria-current="page">Submissions</li>
        </ol></nav>

        <div className="pr-titlebar">
          <div>
            <div className="pr-titleline">
              <h1>{exam?.title ?? "Submissions"}</h1>
              {exam?.course && <span className="pr-pill is-accent">{exam.course}</span>}
              {exam?.status && <span className={`pr-pill ${exam.status === "published" ? "is-success" : "is-muted"}`}>
                {exam.status === "published" ? "Published" : exam.status.replaceAll("_", " ")}</span>}
            </div>
            {!loading && !error && <p className="pr-sub">{counts.started} of {counts.all - counts.demos} students started · {counts.awaiting} awaiting review</p>}
          </div>
          <div className="pr-actions exam-download-actions">
            <button type="button" className="pr-btn progress-refresh-button" onClick={() => void loadProgress(true)} disabled={loading || refreshing}>
              {refreshing ? <LoaderCircle size={16} className="pr-spin" aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
              Refresh
            </button>
            <DownloadAllButton examId={examId} disabled={loading || !!error || !anySubmitted} />
          </div>
        </div>

        {error && <section className="pr-alert is-danger" role="alert" style={{ marginTop: 20 }}>
          <AlertCircle size={20} aria-hidden="true" />
          <span><strong>Progress could not be loaded.</strong> {error}</span>
          <button type="button" className="pr-btn is-small" onClick={() => void loadProgress(true)}>Try again</button>
        </section>}

        <div className="pr-tabs" role="tablist" aria-label="Filter students by status">
          {tabs.map(([key, label]) => <button key={key} type="button" role="tab" className="pr-tab" aria-selected={tab === key}
            aria-controls="submissions-table" onClick={() => setTab(key)}>
            {label}<span className={`pr-count${key === "attention" && counts.attention > 0 ? " is-alert" : ""}`}>{counts[key]}</span>
          </button>)}
        </div>

        <div className="pr-toolbar">
          <label className="pr-search">
            <span className="pr-visually-hidden">Search students</span>
            <Search size={16} aria-hidden="true" />
            <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by name, EID or email" />
          </label>
          {counts.demos > 0 && <p className="pr-note developer-demo-note" aria-label="Saved developer demos">
            <span className="pr-pill is-dashed">{counts.demos} developer demo{counts.demos === 1 ? "" : "s"}</span>{" "}
            shown but never graded or counted as awaiting review
          </p>}
        </div>

        <div className="pr-card pr-table-card" id="submissions-table">
          {loading ? <div className="pr-empty" role="status"><LoaderCircle size={22} className="pr-spin" aria-hidden="true" /><p>Loading student progress…</p></div>
          : !error && students.length === 0 ? <div className="pr-empty"><p>No students are assigned to this exam yet. Upload a roster in Manage exam.</p></div>
          : !error && visible.length === 0 ? <div className="pr-empty"><p>No students match {needle ? `“${query.trim()}”` : "this filter"}.</p>
              <button type="button" className="pr-btn is-small" onClick={() => { setTab("all"); setQuery(""); }}>Show all students</button></div>
          : !error && <>
            <table className="pr-table">
              <thead><tr>
                <th scope="col" style={{ width: "30%" }}>Student</th><th scope="col">Status</th><th scope="col">Checks</th>
                <th scope="col">Submitted</th><th scope="col">Actions</th>
              </tr></thead>
              <tbody>
                {visible.map(student => {
                  const name = student.student_name || "Unnamed student";
                  const live = student.session_id && student.status === "in_progress" && !student.developer_demo
                    && student.video_recording_status === "recording";
                  return <tr key={student.student_id}>
                    <td><div className="pr-student">
                      <span className="pr-avatar" aria-hidden="true">{initials(name)}</span>
                      <div><strong>{name}</strong><small>{student.developer_demo ? "developer demo" : [student.eid, student.email].filter(Boolean).join(" · ")}</small></div>
                    </div></td>
                    <td>{statusPill(student)}</td>
                    <td><div className="pr-checks">
                      {photoCheck(student) || recordingCheck(student)
                        ? <><Check1 check={photoCheck(student)} /><Check1 check={recordingCheck(student)} /></>
                        : <span className="pr-muted">—</span>}
                    </div></td>
                    <td>{submitted(student)}</td>
                    <td>
                      {reviewable(student) ? <div className="pr-row-actions">
                        <a className="pr-btn is-primary is-small" href={`/professor/exam-sessions/${encodeURIComponent(student.session_id!)}/review`}>Review</a>
                        <OverflowMenu label={`More actions for ${name}`} items={[
                          { label: "Download transcript", icon: <Download size={16} aria-hidden="true" />, onSelect: () => void downloadStudentTranscript(student.session_id!) },
                          { label: "Download recommended grade", icon: <Download size={16} aria-hidden="true" />, onSelect: () => void downloadStudentGrade(student.session_id!) },
                        ]} />
                      </div>
                      : live ? <a className="pr-btn is-small" href={`/professor/exam-sessions/${encodeURIComponent(student.session_id!)}/live`}>
                          <Video size={16} aria-hidden="true" />Watch live</a>
                      : <span className="pr-muted" aria-label="No actions">—</span>}
                    </td>
                  </tr>;
                })}
              </tbody>
            </table>
            <div className="pr-table-foot"><span>Showing {visible.length} of {students.length} students</span>
              <span>{counts.graded} graded · {counts.attention} need attention · {counts.awaiting} awaiting review</span></div>
          </>}
        </div>
      </main>
    </div>
  );
}
