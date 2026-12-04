import { useCallback, useEffect, useState } from "react";

export type RecordingNotification = {
  id: string;
  event_type: "recording_declined" | "recording_failed";
  exam_id: string;
  exam_title: string;
  course: string | null;
  student_name: string;
  student_eid: string;
  created_at: string;
};

// The server keeps no read state for these, so "seen" is remembered in this browser only.
const SEEN_KEY = "oralexam:recording-notifications-seen:v1";
const CHANGED = "oralexam:recording-notifications-seen";

function readSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]") as string[]); }
  catch { return new Set(); }
}

export function notificationTitle(item: RecordingNotification) {
  return item.event_type === "recording_declined" ? "Declined recording" : "Recording failed or was interrupted";
}

// The header bell and the dashboard banner share one request per page load.
let request: Promise<RecordingNotification[]> | null = null;
function load(): Promise<RecordingNotification[]> {
  request ??= fetch("/api/auth/professor/recording-notifications", { credentials: "include" })
    .then(async response => {
      if (!response.ok) throw new Error("Recording notifications are unavailable.");
      const data = await response.json();
      return Array.isArray(data) ? data as RecordingNotification[] : [];
    })
    .catch(failure => { request = null; throw failure; });
  return request;
}

/** Recording-consent notifications for the signed-in professor, plus which of them this browser has seen. */
export default function useRecordingNotifications() {
  const [items, setItems] = useState<RecordingNotification[]>([]);
  const [seen, setSeen] = useState<Set<string>>(readSeen);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    load()
      .then(data => { if (alive) setItems(data); })
      .catch(failure => { if (alive) setError(failure instanceof Error ? failure.message : "Recording notifications are unavailable."); });
    const sync = () => setSeen(readSeen());
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => { alive = false; window.removeEventListener(CHANGED, sync); window.removeEventListener("storage", sync); };
  }, []);

  const markSeen = useCallback((ids: string[]) => {
    const next = new Set([...readSeen(), ...ids]);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...next])); } catch { /* still hidden for this page view */ }
    setSeen(next);
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  const unseen = items.filter(item => !seen.has(item.id));
  return { items, unseen, seen, markSeen, error };
}
