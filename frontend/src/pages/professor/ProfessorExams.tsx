import { useCallback, useEffect, useState } from "react";
import ProfessorHeader from "../../components/professor/ProfessorHeader";
import ExamList from "../../components/professor/ExamList";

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
  flagged_count: number;
  awaiting_grading_count?: number;
  submitted_student_count?: number;
  roster_count?: number;
};

function getErrorMessage(data: any, fallback: string): string {
  const detail = data?.detail;

  if (typeof detail === "string") {
    return detail;
  }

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

/** Every exam the professor owns, filterable and searchable. Exams are created with the create-exam wizard. */
export default function ProfessorExams() {
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadExams = useCallback(async () => {
    const response = await fetch("/api/auth/professor/exams", { credentials: "include" });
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
        setError("");
        const userResponse = await fetch("/api/auth/me", { credentials: "include" });
        if (!userResponse.ok) {
          window.location.href = "/professor/login";
          return;
        }
        const user = await userResponse.json();
        if (user.role !== "professor") {
          setError("This account does not have professor access.");
          return;
        }
        await loadExams();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unable to connect to the server.");
      } finally {
        setLoading(false);
      }
    }
    initialize();
  }, [loadExams]);

  return (
    <div className="pr-page professor-exams-page">
      <ProfessorHeader current="exams" />
      <main className="pr-main">
        <div className="pr-titlebar" style={{ marginTop: 4 }}>
          <div>
            <h1>My Exams</h1>
            <p className="pr-sub">Every exam you have created, published or still in draft.</p>
          </div>
          <a className="pr-btn is-primary" href="/professor/exams/new">+ Create exam</a>
        </div>
        {error && <p role="alert" className="pr-alert is-danger" style={{ marginTop: 16 }}>{error}</p>}
        {loading ? <p role="status" style={{ marginTop: 24 }}>Loading your exams…</p>
          : <ExamList exams={exams} onChanged={loadExams} label="My exams" />}
      </main>
    </div>
  );
}
