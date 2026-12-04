import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, LoaderCircle, Play, RefreshCw, Sparkles } from "lucide-react";
import ProfessorHeader from "../../components/professor/ProfessorHeader";
import "../../styles/exam-ui-tokens.css";
import "./exam-review.css";
import RecordingReview from './RecordingReview';
import ProvisionalAssessment from '../../components/exam/ProvisionalAssessment';

type AnswerReview = {
  sequence_num: number;
  question: string;
  answer: string | null;
  interaction_id?: string;
  answer_timestamp_start?: number | string | null;
  answer_timestamp_end?: number | string | null;
  transcript_source?: string;
  response_media_status?: string;
  machine_transcript_draft?: string | null;
  question_audio_assets?: { asset_id: string; audio_url?: string; status: string; playback_status: string }[];
};
import DownloadAllButton from '../../components/professor/DownloadAllButton';

type ReviewData = {
  student_name: string;
  student_eid: string | null;
  exam_title: string;
  exam_template_id?: string | null;
  course: string | null;
  status: string;
  identity_check_completed?: boolean;
  identity_review_required?: boolean;
  video_url: string | null;
  video_recording_status?: string | null;
  recording_expires_at?: string | null;
  answers: AnswerReview[];
  media_events?: { event_id: string; question_sequence_num: number; kind: string;
    media_offset_seconds: number | null; continuity_boundary: boolean }[];
};

type Grade = {
  rubric_criterion: string;
  max_score: number | string;
  model_suggested_score: number | string | null;
  score: number | string | null;
  professor_notes: string | null;
};

type IntegrityEvent = {
  event_type: string;
  event_timestamp: number | string | null;
  severity: number | null;
  notes: string | null;
};

type Turn = {
  sequence_num: number;
  question_source: string | null;
  avatar_root_sequence: number | null;
  avatar_followup_index: number | null;
  question_text: string;
  student_answer_transcript: string | null;
  ai_evaluation: string | null;
  topic: string | null;
  asked_at_s: number | string | null;
};

type Report = {
  session: { started_at?: string | null; ended_at?: string | null };
  interactions: Turn[];
  grades: Grade[];
  integrity_events: IntegrityEvent[];
  assessment?: { status: "done" | "running" | "failed" | "not_started"; error?: string };
  rubric?: { default: boolean; criteria: Array<{ name: string; max_score: number }> };
};

const EVENT_LABELS: Record<string, string> = {
  face_not_visible: "No face visible",
  multiple_faces: "More than one face visible",
};

function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function numberOrNull(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function when(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${
    date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/** Bank questions with their follow-ups, in exam order. */
function groupTurns(turns: Turn[]) {
  const groups = new Map<number, Turn[]>();
  for (const turn of turns) {
    const root = turn.avatar_root_sequence ?? turn.sequence_num;
    groups.set(root, [...(groups.get(root) ?? []), turn]);
  }
  return [...groups.values()];
}

type Neighbour = { session_id: string; student_name: string };
type Tab = "grade" | "camera" | "recording";

/** One attempt: questions, answers and follow-ups on the left; the recording and grading beside them.
 *  Served at /professor/exam-sessions/<id>/review, and at /professor/exams/<exam>/submissions/<id>,
 *  which used to be a second review page with its own grading form. */
export default function ExamSessionReview({ sessionId: givenSessionId }: { sessionId?: string } = {}) {
  // The page lives at /professor/exam-sessions/<session id>/review, so the ID is the segment before "review".
  const match = window.location.pathname.match(/^\/professor\/exam-sessions\/([^/]+)\/review\/?$/);
  const sessionId = givenSessionId ?? (match ? decodeURIComponent(match[1]) : "");
  const [tab, setTab] = useState<Tab>("grade");
  const [neighbours, setNeighbours] = useState<Neighbour[]>([]);
  const [review, setReview] = useState<ReviewData | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [gradeError, setGradeError] = useState("");
  const [mediaError, setMediaError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const segmentEnd = useRef<number | null>(null);
  const questionAudio = useRef<HTMLAudioElement | null>(null);
  const playbackGeneration = useRef(0);
  const bindVideo = useCallback((element: HTMLVideoElement | null) => {
    if (video.current !== element) {
      playbackGeneration.current++;
      video.current?.pause();
      segmentEnd.current = null;
      video.current = element;
    }
  }, []);

  async function playResponse(item: AnswerReview) {
    const player = video.current;
    const generation = ++playbackGeneration.current;
    const start = Number(item.answer_timestamp_start);
    const end = Number(item.answer_timestamp_end);
    if (!player || item.response_media_status !== "available") return;
    setMediaError("");
    questionAudio.current?.pause();
    if (item.answer_timestamp_start == null || item.answer_timestamp_end == null || !Number.isFinite(start)
        || !Number.isFinite(end) || start < 0 || end <= start || !Number.isFinite(player.duration)
        || start > player.duration || end > player.duration) {
      player.pause();
      setMediaError("This exchange cannot be located in the available recording. Use the full recording controls.");
      segmentEnd.current = null;
      return;
    }
    segmentEnd.current = end;
    try { player.currentTime = start; await player.play(); }
    catch {
      if (generation === playbackGeneration.current && video.current === player) {
        segmentEnd.current = null;
        setMediaError("Playback could not start. Use the recording controls or try a supported browser.");
      }
    }
  }



  const loadReport = useCallback(async () => {
    try {
      const response = await fetch(`/api/exam/${encodeURIComponent(sessionId)}/report`, { credentials: "include" });
      if (response.ok) setReport(await response.json() as Report);
    } catch {
      // The recording still shows without the report.
    }
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true); setReview(null); setError(""); setMediaError("");
    async function loadReview() {
      if (!sessionId) {
        setError("The exam session ID is missing.");
        setLoading(false);
        return;
      }
      try {
        const response = await fetch(`/api/exam/sessions/${encodeURIComponent(sessionId)}/review`, { credentials: "include", signal: controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(typeof data.detail === "string" ? data.detail : "Unable to load the exam review.");
        }
        if (!cancelled) setReview(data as ReviewData);
        if (!cancelled) await loadReport();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Unable to load the exam review.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void loadReview();
    return () => { cancelled = true; controller.abort(); playbackGeneration.current++; video.current?.pause(); questionAudio.current?.pause(); questionAudio.current = null; segmentEnd.current = null; };
  }, [sessionId, loadReport]);

  // The assessment runs on the server when the exam finishes; check back until it is ready.
  const assessing = report?.assessment?.status === "running";
  useEffect(() => {
    if (!assessing) return;
    const timer = window.setInterval(() => void loadReport(), 3000);
    return () => window.clearInterval(timer);
  }, [assessing, loadReport]);

  async function retryAssessment() {
    setRetrying(true);
    setGradeError("");
    try {
      const response = await fetch("/api/exam/grade", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof data.detail === "string" ? data.detail : `AI assessment failed (${response.status}).`);
      }
      await loadReport();
    } catch (err) {
      setGradeError(err instanceof Error ? err.message : "AI assessment failed.");
    } finally {
      setRetrying(false);
    }
  }

  const seek = (seconds: number) => {
    if (!video.current) return;
    playbackGeneration.current++; segmentEnd.current = null; questionAudio.current?.pause();
    video.current.currentTime = seconds;
    void video.current.play().catch(() => undefined);
  };

  // The other submitted attempts of this exam, in roster order, for previous/next.
  const examTemplateId = review?.exam_template_id ?? "";
  useEffect(() => {
    if (!examTemplateId) return;
    let alive = true;
    fetch(`/api/exam/templates/${encodeURIComponent(examTemplateId)}/progress`, { credentials: "include" })
      .then(response => response.ok ? response.json() : [])
      .then((rows: Array<{ session_id: string | null; student_name: string; status: string | null; developer_demo?: boolean }>) => {
        if (!alive || !Array.isArray(rows)) return;
        setNeighbours(rows.filter(row => row.session_id && !row.developer_demo
          && ["pending_grading", "flagged", "graded"].includes(row.status ?? ""))
          .map(row => ({ session_id: row.session_id!, student_name: row.student_name })));
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [examTemplateId]);

  const events = report?.integrity_events ?? [];
  const progressLink = review?.exam_template_id
    ? `/professor/exams/${encodeURIComponent(review.exam_template_id)}/submissions` : "/professor/exams";
  const rubricLink = review?.exam_template_id
    ? `/professor/exams/${encodeURIComponent(review.exam_template_id)}/settings/ai-results` : "";
  const status = report?.assessment?.status;
  const position = neighbours.findIndex(item => item.session_id === sessionId);
  const previous = position > 0 ? neighbours[position - 1] : null;
  const next = position >= 0 && position < neighbours.length - 1 ? neighbours[position + 1] : null;
  const reviewHref = (id: string) => `/professor/exam-sessions/${encodeURIComponent(id)}/review`;

  // Questions with their follow-ups, from the report; each exchange also carries its saved answer
  // record (transcript source, question audio, response segment) from the review, by sequence.
  const answers = new Map((review?.answers ?? []).map(item => [item.sequence_num, item]));
  const turns = report?.interactions ?? [];
  const groups: Array<Array<{ seq: number; question: string; answer: string | null; evaluation: string | null;
    followUp: boolean; askedAt: number | null; topic: string | null; item?: AnswerReview }>> = turns.length
    ? groupTurns(turns).map(group => group.map(turn => ({
        seq: turn.sequence_num, question: turn.question_text, item: answers.get(turn.sequence_num),
        answer: answers.get(turn.sequence_num)?.answer ?? turn.student_answer_transcript,
        evaluation: turn.ai_evaluation, followUp: (turn.avatar_followup_index ?? 0) > 0,
        askedAt: numberOrNull(turn.asked_at_s), topic: turn.topic })))
    : (review?.answers ?? []).map(item => [{ seq: item.sequence_num, question: item.question, answer: item.answer,
        evaluation: null, followUp: false, askedAt: null, topic: null, item }]);
  const covered = new Set(groups.flat().map(turn => turn.seq));
  for (const item of review?.answers ?? []) if (!covered.has(item.sequence_num))
    groups.push([{ seq: item.sequence_num, question: item.question, answer: item.answer, evaluation: null,
      followUp: false, askedAt: null, topic: null, item }]);

  const aiStatus = status === "running" ? <p className="pr-note" role="status" style={{ display: "flex", gap: 6, alignItems: "center" }}>
      <Sparkles size={14} aria-hidden="true" />Preparing the AI assessment… this usually takes under a minute.</p>
    : status === "failed" ? <div className="pr-alert is-danger" role="alert" style={{ margin: "8px 0" }}>
      <span>The AI assessment did not finish: {report?.assessment?.error}</span>
      <button type="button" className="pr-btn is-small" onClick={() => void retryAssessment()} disabled={retrying}>
        {retrying ? <LoaderCircle size={14} className="pr-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
        {retrying ? "Assessing…" : "Try again"}
      </button></div>
    : null;
  const rubricNote = <>{report?.rubric?.default === false ? "Your rubric for this exam" : "Default rubric"}
    {rubricLink && <> · <a href={rubricLink}>Change rubric</a></>} · Suggestions only; you confirm each score.</>;

  const tabs: Array<[Tab, string, number | null]> = [["grade", "Grade", null], ["camera", "Camera", events.length], ["recording", "Recording", null]];

  return (
    <div className="pr-page professor-review-page">
      <ProfessorHeader current="exams" />
      <main className="pr-main">
        <nav aria-label="Breadcrumb"><ol className="pr-crumbs">
          <li><a href="/professor/exams">My Exams</a></li>
          <li><a href={progressLink}>{review?.exam_title ? `${review.exam_title} submissions` : "Submissions"}</a></li>
          <li aria-current="page">{review?.student_name ?? "Attempt"}</li>
        </ol></nav>

        <div className="pr-titlebar pr-review-head">
          <div>
            {review && <div className="pr-titleline">
              <h1>{review.student_name}</h1>
              <span className={`pr-pill ${review.status === "graded" ? "is-success" : review.status === "flagged" ? "is-danger" : "is-warning"}`}>
                {review.status === "pending_grading" ? "Awaiting review" : review.status.replaceAll("_", " ").replace(/^\w/, c => c.toUpperCase())}</span>
              {review.identity_check_completed && !review.identity_review_required && <span className="pr-pill is-success">Photo matched</span>}
              {review.identity_review_required && <span className="pr-pill is-danger">Identity review</span>}
              {review.video_recording_status === "completed" && <span className="pr-pill is-success">Recorded</span>}
            </div>}
            {review && <p className="pr-sub">{[review.student_eid, review.course ? `${review.exam_title}, ${review.course}` : review.exam_title,
              when(report?.session.started_at)].filter(Boolean).join(" · ")}</p>}
          </div>
          <div className="pr-actions exam-download-actions">
            <DownloadAllButton sessionId={sessionId} disabled={loading || !!error || !review} />
            {neighbours.length > 1 && position >= 0 && <nav className="pr-stepper-nav" aria-label="Other submitted attempts">
              {previous ? <a href={reviewHref(previous.session_id)} aria-label={`Previous: ${previous.student_name}`}><ChevronLeft size={18} aria-hidden="true" /></a>
                : <span aria-disabled="true"><ChevronLeft size={18} aria-hidden="true" /></span>}
              <p>{position + 1} of {neighbours.length} submitted</p>
              {next ? <a href={reviewHref(next.session_id)} aria-label={`Next: ${next.student_name}`}><ChevronRight size={18} aria-hidden="true" /></a>
                : <span aria-disabled="true"><ChevronRight size={18} aria-hidden="true" /></span>}
            </nav>}
          </div>
        </div>

        {loading ? (
          <section className="pr-empty" role="status">
            <LoaderCircle size={24} className="pr-spin" aria-hidden="true" />
            <p>Loading the submitted exam review…</p>
          </section>
        ) : error ? (
          <section className="pr-alert is-danger" role="alert" style={{ marginTop: 20 }}>
            <span><strong>Review unavailable.</strong> {error}</span>
          </section>
        ) : review ? (
          <div className="pr-review-layout">
            <section className="pr-review-main" aria-labelledby="qa-heading">
              {review.identity_review_required && review.identity_check_completed === false &&
                <p role="status" className="pr-alert is-warning">Identity was not verified by a photo check. This attempt requires professor identity review.</p>}
              <header>
                <h2 id="qa-heading">Questions and answers</h2>
                <p className="pr-note">Exchange seek positions are approximate times reported by the student's browser. They may include question reading and silence; they do not prove when an answer was spoken.</p>
              </header>
              {groups.length === 0 ? <p className="pr-card pr-empty">No answers were saved for this session.</p> : groups.map((group, index) =>
                <article className="pr-card pr-question" key={group[0].seq} aria-label={`Question ${index + 1}`}>
                  <p className="pr-question-label">Question {index + 1}{group[0].topic ? ` · ${group[0].topic}` : ""}</p>
                  <ol className="pr-turns">
                    {group.map(turn => <li key={turn.seq} className={`pr-turn${turn.followUp ? " is-follow-up" : ""}`}>
                      <div className="pr-turn-head">
                        <div>
                          {turn.followUp && <p className="pr-turn-kind">Follow-up asked</p>}
                          <h3>{turn.question}</h3>
                        </div>
                        {turn.askedAt !== null && <button type="button" className="pr-ts review-timestamp" onClick={() => seek(turn.askedAt!)}
                          aria-label={`Play the recording from ${clock(turn.askedAt)}`}><Play size={12} aria-hidden="true" />{clock(turn.askedAt)}</button>}
                      </div>
                      <p className="pr-answer">{turn.answer || <em>No answer submitted.</em>}</p>
                      {turn.evaluation && <p className="pr-eval"><strong>AI evaluation</strong>{turn.evaluation}</p>}
                      {turn.item && <ExchangeDetails item={turn.item} onPlay={() => void playResponse(turn.item!)}
                        onAudioPlay={audio => { playbackGeneration.current++; segmentEnd.current = null; video.current?.pause();
                          if (questionAudio.current !== audio) questionAudio.current?.pause();
                          questionAudio.current = audio; audio.playbackRate = video.current?.playbackRate ?? 1; }}
                        onAudioError={() => setMediaError('Saved question audio is missing, expired, or unsupported. The delivered question text remains available.')} />}
                    </li>)}
                  </ol>
                </article>)}
              <section className="pr-card pr-timeline review-timeline">
                <details><summary>Delivery and interruption timeline</summary>
                  <p>Times are approximate recording offsets reported by the browser. An interruption marks a continuity boundary; missing observations are not filled in.</p>
                  {review.media_events?.length ? <ol>{review.media_events.map(event => <li key={event.event_id}>
                    Question {event.question_sequence_num}: {{question_presented:'Question shown', question_audio_started:'Question audio started (browser reported)',
                      question_audio_ended:'Question audio ended (browser reported)', question_audio_failed:'Question audio stopped or failed',
                      student_response_submitted:'Answer submitted', recording_interrupted:'Recording interrupted — continuity boundary',
                      recording_ended:'Recording ended — continuity boundary'}[event.kind] || 'Media observation'}
                    {event.media_offset_seconds === null ? ' · offset unavailable' : ` · approximately ${Number(event.media_offset_seconds).toFixed(1)} seconds`}
                  </li>)}</ol> : <p>No delivery or interruption observations were saved for this recording.</p>}
                </details>
              </section>
            </section>

            <aside className="pr-side" aria-label="Recording and grading">
              <div className="pr-side-heading">
                <h2 id="recording-heading">Recording</h2>
                <label className="pr-speed">Playback speed
                  <select defaultValue="1" onChange={event => {
                    if (video.current) video.current.playbackRate = Number(event.target.value);
                    if (questionAudio.current) questionAudio.current.playbackRate = Number(event.target.value);
                  }}>
                    <option value="0.5">0.5×</option><option value="1">1×</option>
                    <option value="1.5">1.5×</option><option value="2">2×</option>
                  </select>
                </label>
              </div>
              {review.video_url ? <video ref={bindVideo} controls preload="metadata" src={review.video_url ?? undefined}
                onError={() => setMediaError("Recording unavailable, expired, or unsupported by this browser.")}
                onPlay={() => questionAudio.current?.pause()}
                onTimeUpdate={() => { if (video.current && segmentEnd.current !== null && video.current.currentTime >= segmentEnd.current) { video.current.pause(); segmentEnd.current = null; } }}
                onSeeking={() => { if (video.current && segmentEnd.current !== null && video.current.currentTime > segmentEnd.current) segmentEnd.current = null; }}
                aria-label={`Video and audio recording for ${review.student_name}`}>
                Your browser cannot play this exam recording.
              </video> : <p className="pr-video-missing" role="status">Recording {review.video_recording_status?.replaceAll("_", " ") || "unavailable"}. Submitted answers remain available.</p>}
              {mediaError && <p role="alert" className="pr-alert is-danger">{mediaError}</p>}

              <div className="pr-card pr-side-panel">
                <div className="pr-tabs" role="tablist" aria-label="Attempt details">
                  {tabs.map(([key, label, count]) => <button key={key} type="button" role="tab" id={`review-tab-${key}`} className="pr-tab"
                    aria-selected={tab === key} aria-controls={`review-panel-${key}`} onClick={() => setTab(key)}>
                    {label}{count !== null && <span className="pr-count">{count}</span>}</button>)}
                </div>
                <div className="pr-panel-body" role="tabpanel" id="review-panel-grade" aria-labelledby="review-tab-grade" hidden={tab !== "grade"}>
                  {sessionId && <ProvisionalAssessment sessionId={sessionId} aiStatus={aiStatus} rubricNote={rubricNote}
                    onConfirmed={next => { setReview(current => current ? { ...current, status: next } : current); void loadReport(); }} />}
                  {gradeError && <p role="alert" className="pr-alert is-danger">{gradeError}</p>}
                </div>
                <div className="pr-panel-body" role="tabpanel" id="review-panel-camera" aria-labelledby="review-tab-camera" hidden={tab !== "camera"}>
                  <h2 id="flags-heading" style={{ display: "flex", gap: 6, alignItems: "center" }}><AlertTriangle size={16} aria-hidden="true" />Camera presence</h2>
                  {events.length === 0 ? <p>No presence flags were recorded.</p> : <ul className="pr-flags">
                    {events.map((event, index) => {
                      const at = numberOrNull(event.event_timestamp);
                      return <li key={`${event.event_type}-${index}`}>
                        {at !== null ? <button type="button" className="pr-ts" onClick={() => seek(at)} aria-label={`Play the recording from ${clock(at)}`}>{clock(at)}</button> : <span className="pr-muted">—</span>}
                        <span>{EVENT_LABELS[event.event_type] ?? event.notes ?? event.event_type}
                          {event.severity !== null && <span className="pr-note"> · severity {event.severity}</span>}</span>
                      </li>;
                    })}
                  </ul>}
                </div>
                <div className="pr-panel-body" role="tabpanel" id="review-panel-recording" aria-labelledby="review-tab-recording" hidden={tab !== "recording"}>
                  <p>Recording retention deadline: {review.recording_expires_at ? new Date(review.recording_expires_at).toLocaleString() : 'unavailable'}.</p>
                  <RecordingReview sessionId={sessionId} showPlayback={false} />
                </div>
              </div>
            </aside>
          </div>
        ) : null}
      </main>
    </div>
  );
}

const SOURCE_LABELS: Record<string, string> = {
  confirmed_transcript: "Student-confirmed speech transcript",
  automatic_transcript: "Automatic speech transcript (not student reviewed)",
  unanswered_voice: "No intelligible spoken response",
  typed: "Typed answer",
  timeout: "Question timed out",
};

/** What was saved for one exchange: how the answer was captured, the delivered question audio, and the response segment. */
function ExchangeDetails({ item, onPlay, onAudioPlay, onAudioError }: { item: AnswerReview; onPlay: () => void;
  onAudioPlay: (audio: HTMLAudioElement) => void; onAudioError: () => void }) {
  return <div className="pr-exchange-meta">
    <p>Transcript source: {SOURCE_LABELS[item.transcript_source ?? ""] ?? "Legacy source unknown"}.</p>
    {item.response_media_status === "available"
      ? <button type="button" className="pr-btn is-small" onClick={onPlay}><Play size={12} aria-hidden="true" />Play exchange {item.sequence_num}</button>
      : <p>Response segment offsets unavailable; use the full recording controls.</p>}
    {item.question_audio_assets?.length ? <section aria-label={`Question audio for exchange ${item.sequence_num}`} style={{ display: "grid", gap: 4 }}>
      {item.question_audio_assets.map(asset => <div key={asset.asset_id}>
        <p>{asset.playback_status === 'ended_reported' ? 'Saved question audio; browser reported playback ended.'
          : asset.playback_status === 'started_reported' ? 'Saved question audio; browser reported playback started, without a completed-playback report.'
          : 'Generated question audio; browser playback was not reported.'}</p>
        {asset.status === 'ready' && asset.audio_url ? <audio controls preload="metadata" src={asset.audio_url}
          aria-label={`Saved question audio for exchange ${item.sequence_num}`}
          onPlay={event => onAudioPlay(event.currentTarget)} onError={onAudioError} />
          : <p>Saved question audio has expired or is unavailable.</p>}
      </div>)}
      <p>These browser reports do not prove what the student heard.</p>
    </section> : <p>Original delivered-question audio unavailable. The saved question text is shown above.</p>}
    {item.machine_transcript_draft && <details><summary>Original speech draft</summary><p>{item.machine_transcript_draft}</p></details>}
  </div>;
}
