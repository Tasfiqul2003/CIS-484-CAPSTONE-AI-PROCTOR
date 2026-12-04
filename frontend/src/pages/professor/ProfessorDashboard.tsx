import { useCallback, useEffect, useState } from "react";
import ProfessorHeader from "../../components/professor/ProfessorHeader";
import ExamList from "../../components/professor/ExamList";
import useRecordingNotifications, { notificationTitle } from "../../components/professor/useRecordingNotifications";
import { AlertTriangle, X } from "lucide-react";

type Professor = {
  username: string;
  role: string;
};

type Exam = {
  id: string;
  title: string;
  course: string;
  description: string | null;
  icon: string | null;
  created_at: string | null;
  status: "draft" | "published";
  question_count: number;
  submission_count: number;
  in_progress_count: number;
  awaiting_grading_count: number;
  completed_count: number;
  flagged_count: number;
  submitted_student_count?: number;
  roster_count?: number;
};

function getErrorMessage(data: any, fallback: string): string {
  const detail = data?.detail;

  if (typeof detail === "string") return detail;

  if (Array.isArray(detail)) {
    return detail
      .map((item) =>
        typeof item === "string"
          ? item
          : item?.msg || JSON.stringify(item)
      )
      .join("; ");
  }

  if (detail && typeof detail === "object") {
    return detail.message || JSON.stringify(detail);
  }

  return fallback;
}

export default function ProfessorDashboard() {
  const [professor, setProfessor] = useState<Professor | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { unseen, markSeen } = useRecordingNotifications();

  const loadExams = useCallback(async () => {
    const response = await fetch("/api/auth/professor/exams", {
      credentials: "include",
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        window.location.href = "/professor/login";
        return;
      }
      throw new Error(getErrorMessage(data, "Unable to load your examinations."));
    }
    setExams(data ?? []);
  }, []);

  useEffect(() => {
    async function initialize() {
      try {
        const response = await fetch("/api/auth/me", { credentials: "include" });
        if (!response.ok) {
          window.location.href = "/professor/login";
          return;
        }
        const user = await response.json();
        if (user.role !== "professor") {
          setError("This account does not have professor access.");
          return;
        }
        setProfessor(user);
        await loadExams();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to connect to the server.");
      } finally {
        setLoading(false);
      }
    }
    initialize();
  }, [loadExams]);

  if (loading) {
    return <div className="pr-page"><ProfessorHeader current="dashboard" />
      <main className="pr-main"><p role="status">Loading your dashboard…</p></main></div>;
  }
  if (!professor) {
    return <div className="pr-page"><ProfessorHeader current="dashboard" />
      <main className="pr-main">
        <p role="alert" className="pr-alert is-danger">{error || "Please sign in again."}</p>
        <p><a href="/professor/login">Return to login</a></p>
      </main></div>;
  }

  const professorName = professor.username.split(".").pop()?.replace(/^./, letter => letter.toUpperCase()) || "Professor";
  const awaiting = exams.reduce((total, exam) => total + (exam.awaiting_grading_count ?? 0), 0);
  const awaitingExams = exams.filter(exam => (exam.awaiting_grading_count ?? 0) > 0).length;
  const latest = unseen[0];

  return (
    <div className="pr-page professor-dashboard-page">
      <ProfessorHeader current="dashboard" />
      <main className="pr-main">
        {latest && <div className="pr-alert is-warning" role="status">
          <AlertTriangle size={18} aria-hidden="true" style={{ color: "var(--oe-warning)" }} />
          <span><strong>{latest.student_name} · {notificationTitle(latest)}</strong> for {latest.exam_title}
            {unseen.length > 1 ? ` (and ${unseen.length - 1} more in the bell)` : ""}. {new Date(latest.created_at).toLocaleString()}.</span>
          <a className="pr-btn is-small" href={`/professor/exams/${encodeURIComponent(latest.exam_id)}/submissions`}
            onClick={() => markSeen([latest.id])}>View submissions</a>
          <button type="button" className="pr-icon-btn is-plain" aria-label="Dismiss" onClick={() => markSeen(unseen.map(item => item.id))}>
            <X size={16} aria-hidden="true" /></button>
        </div>}
        {error && <p role="alert" className="pr-alert is-danger" style={{ marginTop: 16 }}>{error}</p>}

        <div className="pr-titlebar" style={{ marginTop: latest ? 24 : 4 }}>
          <div>
            <h1>Welcome back, {professorName}.</h1>
            <p className="pr-sub">{awaiting > 0
              ? <><strong style={{ color: "var(--oe-text)" }}>{awaiting} attempt{awaiting === 1 ? "" : "s"}</strong> waiting for your review across {awaitingExams} exam{awaitingExams === 1 ? "" : "s"}.</>
              : exams.length ? "Nothing is waiting for your review." : "Create your first exam to get started."}</p>
          </div>
          <div className="pr-actions">
            <a className="pr-btn" href="/professor/avatar">Set up avatar</a>
            <a className="pr-btn is-primary" href="/professor/exams/new">+ Create exam</a>
          </div>
        </div>

        <ExamList exams={exams} onChanged={loadExams} />
      </main>
    </div>
  );
}
