import { useEffect, useRef, useState } from "react";
import { Bell, UserRound } from "lucide-react";
import OralExamMark from "../brand/OralExamMark";
import useRecordingNotifications, { notificationTitle } from "./useRecordingNotifications";

let signedInName: Promise<string> | null = null;

/** The signed-in professor's display name, fetched once per page load. */
function loadName(): Promise<string> {
  signedInName ??= fetch("/api/auth/me", { credentials: "include" })
    .then(response => response.ok ? response.json() : null)
    .then((me: { name?: string | null; username?: string } | null) => me?.name || me?.username || "")
    .catch(() => "");
  return signedInName;
}

function NotificationBell() {
  const { items, unseen, seen, markSeen } = useRecordingNotifications();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", escape); };
  }, [open]);
  const toggle = () => {
    if (!open && unseen.length) markSeen(unseen.map(item => item.id));
    setOpen(value => !value);
  };
  return <div className="pr-bell" ref={wrap}>
    <button type="button" className="pr-bell-button" onClick={toggle} aria-expanded={open}
      aria-label={unseen.length ? `Recording notifications, ${unseen.length} new` : "Recording notifications"}>
      <Bell size={20} aria-hidden="true" />
      {unseen.length > 0 && <span className="pr-bell-count" aria-hidden="true">{unseen.length}</span>}
    </button>
    {open && <div className="pr-bell-panel" role="region" aria-label="Recording notifications">
      <h2>Recording notifications</h2>
      {items.length === 0 ? <p className="pr-note" style={{ padding: "4px 8px 8px" }}>No students have declined recording, and no recordings have failed.</p>
        : items.map(item => <a key={item.id} className={`pr-bell-item${seen.has(item.id) ? "" : " is-unseen"}`}
            href={`/professor/exams/${encodeURIComponent(item.exam_id)}/submissions`}>
          <strong>{item.student_name} · {notificationTitle(item)}</strong>
          <span>{item.exam_title}{item.course ? ` · ${item.course}` : ""}</span>
          <small>{new Date(item.created_at).toLocaleString()}</small>
        </a>)}
    </div>}
  </div>;
}

/** One top bar for every professor page: logo, navigation, notifications, who is signed in, Log Out.
 *  `current` marks the section; pages inside an exam (submissions, review, create, manage) are "exams".
 *  `title` is accepted for older callers and no longer shown. */
export default function ProfessorHeader({ current }: { title?: string; current?: "dashboard" | "exams" | "avatar" }) {
  const [name, setName] = useState("");
  useEffect(() => {
    let alive = true;
    void loadName().then(value => { if (alive) setName(value); });
    return () => { alive = false; };
  }, []);
  const logOut = async () => {
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }); }
    finally { window.location.href = "/professor/login"; }
  };
  return <header className="simple-header professor-topbar pr-topbar">
    <a className="logo" href="/professor/dashboard" aria-label="OralExam AI dashboard">
      <span className="logo-icon" aria-hidden="true"><OralExamMark size={34} /></span>
      <span>OralExam AI</span>
    </a>
    <nav className="professor-topbar-nav" aria-label="Professor pages">
      <a href="/professor/dashboard" aria-current={current === "dashboard" ? "page" : undefined}>Dashboard</a>
      <a href="/professor/exams" aria-current={current === "exams" ? "page" : undefined}>My Exams</a>
      <a href="/professor/avatar" aria-current={current === "avatar" ? "page" : undefined}>Avatar</a>
    </nav>
    <div className="pr-topbar-end portal-header-actions">
      <NotificationBell />
      {name && <span className="professor-topbar-user"><UserRound size={16} aria-hidden="true" />{name}</span>}
      <button type="button" className="pr-btn is-small dashboard-logout professor-topbar-logout" onClick={() => void logOut()}>Log Out</button>
    </div>
  </header>;
}
