import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Copy, FileText, GripVertical, LoaderCircle, Plus, Trash2, Upload, X } from "lucide-react";
import ProfessorHeader from "../../components/professor/ProfessorHeader";

const examIcons = [
  { icon: "🎙️", name: "Oral Exam" },
  { icon: "📚", name: "Course" },
  { icon: "💻", name: "Technology" },
  { icon: "📊", name: "Business" },
  { icon: "🔬", name: "Science" },
  { icon: "🌎", name: "Other" },
];

const STEPS = ["Details", "Questions", "Course materials", "Rubric", "Review & create"] as const;
const QUESTION_TYPES = ".csv,.txt,.docx,.pdf,.pptx";
const MATERIAL_TYPES = ".pdf,.docx,.pptx,.txt";
const DRAFT_KEY = "oralexam:create-exam-draft:v1";

type Question = { id: string; text: string; keyPoints: string; showKeyPoints: boolean };
type Criterion = { name: string; max_score: number; description?: string | null };
type Draft = { course: string; examName: string; description: string; icon: string; questions: Question[];
  rubricMode: "default" | "custom"; custom: Criterion[]; savedAt: string };

let counter = 0;
const newId = () => `q${Date.now().toString(36)}${(counter++).toString(36)}`;
const blankQuestion = (text = ""): Question => ({ id: newId(), text, keyPoints: "", showKeyPoints: false });

function detail(data: unknown, fallback: string) {
  const value = (data as { detail?: unknown } | null)?.detail;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(item => typeof item === "string" ? item : (item as { msg?: string })?.msg ?? "").filter(Boolean).join("; ") || fallback;
  return fallback;
}

function readDraft(): Draft | null {
  try {
    const value = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null") as Draft | null;
    return value && typeof value === "object" && Array.isArray(value.questions) ? value : null;
  } catch { return null; }
}

/** Create an exam in five steps: details, questions (typed, uploaded, or both, in one editable list),
 *  course materials, the grading rubric, and a final check. The draft is kept in this browser until
 *  the exam is created; uploaded files are not, and must be chosen again after leaving the page. */
export default function CreateExam() {
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [course, setCourse] = useState("");
  const [examName, setExamName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("🎙️");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [mode, setMode] = useState<"write" | "upload">("write");
  const [parsing, setParsing] = useState(false);
  const [imported, setImported] = useState<{ name: string; ids: string[] } | null>(null);
  const [materials, setMaterials] = useState<File[]>([]);
  const [defaults, setDefaults] = useState<Criterion[]>([]);
  const [rubricMode, setRubricMode] = useState<"default" | "custom">("default");
  const [custom, setCustom] = useState<Criterion[]>([{ name: "", max_score: 10, description: "" }]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState("");
  const [savedAt, setSavedAt] = useState("");
  const [restored, setRestored] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = useRef(false);

  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      setCourse(draft.course); setExamName(draft.examName); setDescription(draft.description); setIcon(draft.icon || "🎙️");
      setQuestions(draft.questions); setRubricMode(draft.rubricMode); setCustom(draft.custom?.length ? draft.custom : custom);
      setSavedAt(draft.savedAt); setRestored(true);
    }
    loaded.current = true;
    fetch("/api/exam/rubric-defaults", { credentials: "include" })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (Array.isArray(data?.criteria)) setDefaults(data.criteria); })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft (everything but the files) in this browser while the professor works.
  useEffect(() => {
    if (!loaded.current) return;
    const timer = window.setTimeout(() => {
      const empty = !course && !examName && !description && questions.every(q => !q.text.trim());
      try {
        if (empty) { localStorage.removeItem(DRAFT_KEY); return; }
        const at = new Date().toISOString();
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ course, examName, description, icon, questions, rubricMode, custom, savedAt: at } satisfies Draft));
        setSavedAt(at);
      } catch { /* the draft simply is not kept */ }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [course, examName, description, icon, questions, rubricMode, custom]);

  useEffect(() => { heading.current?.focus(); }, [step]);

  const filled = questions.filter(q => q.text.trim());
  const customValid = custom.filter(c => c.name.trim());
  const customError = rubricMode === "custom" && (customValid.length === 0
    ? "Add at least one criterion with a name."
    : customValid.some(c => !(Number(c.max_score) > 0 && Number(c.max_score) <= 100)) ? "Each criterion needs 1–100 points."
    : new Set(customValid.map(c => c.name.trim().toLowerCase())).size !== customValid.length ? "Criterion names must be different." : "");
  const rubric = rubricMode === "default" ? defaults : customValid;

  function check(target: number): string {
    if (target > 0 && (!course.trim() || !examName.trim())) return "Enter a course and an exam name first.";
    if (target > 3 && customError) return customError;
    return "";
  }
  function go(target: number) {
    const problem = target > step ? check(target) : "";
    if (problem) { setError(problem); return; }
    setError(""); setStep(target); setReached(value => Math.max(value, target));
  }

  const updateQuestion = (id: string, change: Partial<Question>) =>
    setQuestions(current => current.map(q => q.id === id ? { ...q, ...change } : q));
  const move = (from: number, to: number) => setQuestions(current => {
    if (to < 0 || to >= current.length || from === to) return current;
    const next = [...current]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next;
  });

  async function parseFile(file: File | undefined) {
    if (!file) return;
    setParsing(true); setError("");
    try {
      const form = new FormData(); form.append("file", file);
      const response = await fetch("/api/exam/question-files/parse", { method: "POST", credentials: "include", body: form });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(detail(data, "This file could not be read."));
      const added = (data.questions as string[]).map(text => blankQuestion(text));
      setQuestions(current => [...current.filter(q => q.text.trim()), ...added]);
      setImported({ name: file.name, ids: added.map(q => q.id) });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "This file could not be read.");
    } finally {
      setParsing(false);
    }
  }

  function addMaterials(files: FileList | null) {
    if (!files?.length) return;
    setMaterials(current => [...current, ...Array.from(files).filter(file => !current.some(f => f.name === file.name && f.size === file.size))]);
  }

  async function create() {
    const problem = check(4);
    if (problem) { setError(problem); return; }
    setError(""); setSaving("Creating the exam…");
    let examId = "";
    try {
      const response = await fetch("/api/exam/templates", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ course: course.trim(), title: examName.trim(), description: description.trim(), icon }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(detail(data, "Unable to create the examination."));
      examId = data.id;
      const later = (what: string, why: string) => new Error(`The exam was created, but ${what}: ${why} You can finish this in Manage exam.`);

      if (filled.length) {
        setSaving(`Saving ${filled.length} question${filled.length === 1 ? "" : "s"}…`);
        const saved = await fetch(`/api/exam/templates/${encodeURIComponent(examId)}/question-list`, {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questions: filled.map(q => ({ text: q.text.trim(), key_points: q.keyPoints.trim() || null })) }),
        });
        if (!saved.ok) throw later("the questions were not saved", detail(await saved.json().catch(() => null), "Unknown error."));
      }
      for (const [index, material] of materials.entries()) {
        setSaving(`Uploading course material ${index + 1} of ${materials.length}…`);
        const form = new FormData(); form.append("file", material);
        const uploaded = await fetch(`/api/exam/templates/${encodeURIComponent(examId)}/materials`, { method: "POST", credentials: "include", body: form });
        if (!uploaded.ok) throw later(`${material.name} was not uploaded`, detail(await uploaded.json().catch(() => null), "Unknown error."));
      }
      if (rubric.length) {
        setSaving("Saving the rubric…");
        const saved = await fetch(`/api/exam/templates/${encodeURIComponent(examId)}/rubric`, {
          method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ criteria: rubric.map(c => ({ name: c.name.trim(), max_score: Number(c.max_score), description: c.description?.trim() || null })) }),
        });
        if (!saved.ok) throw later("the rubric was not saved", detail(await saved.json().catch(() => null), "Unknown error."));
      }
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ }
      window.location.href = `/professor/exams/${encodeURIComponent(examId)}`;
    } catch (failure) {
      setSaving("");
      setError(failure instanceof Error ? failure.message : "Unable to connect to the server.");
      if (examId) setReached(-1);   // created: stop the wizard from creating a second copy
    }
  }

  const created = reached === -1;
  const discard = () => {
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* nothing kept */ }
    setCourse(""); setExamName(""); setDescription(""); setIcon("🎙️"); setQuestions([]); setRubricMode("default");
    setCustom([{ name: "", max_score: 10, description: "" }]); setRestored(false); setStep(0); setReached(0); setImported(null);
  };

  return <div className="pr-page create-exam-page">
    <ProfessorHeader current="exams" />
    <main className="pr-main is-narrow">
      <nav aria-label="Breadcrumb"><ol className="pr-crumbs">
        <li><a href="/professor/exams">My Exams</a></li>
        <li aria-current="page">New exam{examName.trim() ? `: ${examName.trim()}` : ""}</li>
      </ol></nav>
      <div className="pr-titlebar"><h1>Create exam</h1></div>
      {restored && <p className="pr-alert is-success" role="status" style={{ marginTop: 16 }}>
        <span>We restored your unsaved draft{savedAt ? ` from ${new Date(savedAt).toLocaleString()}` : ""}. Course material files need choosing again.</span>
        <button type="button" className="pr-btn is-small" onClick={discard}>Start over</button>
      </p>}

      <ol className="pr-card pr-steps" aria-label="Steps">
        {STEPS.map((label, index) => <li key={label} style={{ display: "contents" }}>
          {index > 0 && <span className={`pr-step-line${index <= step ? " is-done" : ""}`} aria-hidden="true" />}
          <span className={`pr-step${index < step ? " is-done" : index === step ? " is-current" : ""}`}>
            <button type="button" disabled={created || index > Math.max(reached, step) || index === step} onClick={() => go(index)}
              aria-current={index === step ? "step" : undefined}>
              <span className="pr-step-dot">{index < step ? <Check size={14} strokeWidth={3} aria-hidden="true" /> : index + 1}</span>{label}
            </button>
          </span>
        </li>)}
      </ol>

      <section className="pr-card pr-wizard-card" aria-labelledby="step-heading">
        {step === 0 && <>
          <header><div><h2 id="step-heading" ref={heading} tabIndex={-1}>Details</h2>
            <p className="pr-sub">What students see when they pick this exam.</p></div></header>
          <div className="pr-stack">
            <div className="pr-grid-2">
              <div className="pr-field"><label htmlFor="course">Course</label>
                <input id="course" value={course} onChange={e => setCourse(e.target.value)} placeholder="e.g. CIS 444" maxLength={120} /></div>
              <div className="pr-field"><label htmlFor="exam-name">Exam name</label>
                <input id="exam-name" value={examName} onChange={e => setExamName(e.target.value)} placeholder="e.g. Database basics" maxLength={200} /></div>
            </div>
            <div className="pr-field"><label htmlFor="description">Description <span className="pr-hint">(optional)</span></label>
              <textarea id="description" rows={3} value={description} onChange={e => setDescription(e.target.value)} /></div>
            <div className="pr-field"><span className="pr-label" id="icon-label">Exam icon</span>
              <div className="pr-icon-choices" role="group" aria-labelledby="icon-label">
                {examIcons.map(item => <button key={item.icon} type="button" className="pr-icon-choice" aria-pressed={icon === item.icon}
                  onClick={() => setIcon(item.icon)}><span aria-hidden="true">{item.icon}</span>{item.name}</button>)}
              </div></div>
          </div>
        </>}

        {step === 1 && <>
          <header>
            <div><h2 id="step-heading" ref={heading} tabIndex={-1}>Questions</h2>
              <p className="pr-sub">Write them here, upload a file, or both. Everything ends up in one list you can edit.</p></div>
            <div className="pr-segment" role="group" aria-label="How to add questions">
              <button type="button" aria-pressed={mode === "write"} onClick={() => setMode("write")}>Write</button>
              <button type="button" aria-pressed={mode === "upload"} onClick={() => setMode("upload")}>Upload file</button>
            </div>
          </header>
          {mode === "upload" && <label className={`pr-drop${dropping ? " is-over" : ""}`}
            onDragOver={e => { e.preventDefault(); setDropping(true); }} onDragLeave={() => setDropping(false)}
            onDrop={e => { e.preventDefault(); setDropping(false); void parseFile(e.dataTransfer.files[0]); }}>
            {parsing ? <LoaderCircle size={22} className="pr-spin" aria-hidden="true" /> : <Upload size={22} aria-hidden="true" style={{ color: "var(--oe-accent)" }} />}
            <span><strong>{parsing ? "Reading the file…" : "Drop a question file or choose one"}</strong>
              <span className="pr-hint"> · CSV, TXT, DOCX, PDF or PPTX, up to 10 MB. One question per line or row.</span></span>
            <span className="pr-btn is-small">Choose file</span>
            <input type="file" accept={QUESTION_TYPES} aria-label="Choose a question file" disabled={parsing}
              onChange={e => { void parseFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>}
          {imported && <div className="pr-alert is-success" role="status" style={{ marginTop: 14 }}>
            <Check size={16} aria-hidden="true" />
            <span>{imported.ids.length} question{imported.ids.length === 1 ? "" : "s"} added from <strong>{imported.name}</strong>. Check them below.</span>
            <button type="button" className="pr-btn is-small is-ghost" onClick={() => {
              setQuestions(current => current.filter(q => !imported.ids.includes(q.id))); setImported(null);
            }}>Undo</button>
          </div>}

          {questions.length === 0 && mode === "write" && <p className="pr-note" style={{ marginTop: 18 }}>No questions yet. Add one below, or switch to Upload file.</p>}
          <ol className="pr-qlist" aria-label="Question list">
            {questions.map((q, index) => <li key={q.id}
              className={`pr-card pr-q${dragged === q.id ? " is-dragging" : ""}${over === q.id && dragged !== q.id ? " is-drop-target" : ""}`}
              onDragOver={e => { if (dragged) { e.preventDefault(); setOver(q.id); } }}
              onDrop={e => { e.preventDefault(); if (dragged) move(questions.findIndex(item => item.id === dragged), index); setDragged(null); setOver(null); }}>
              <div className="pr-q-move">
                <span draggable onDragStart={() => setDragged(q.id)} onDragEnd={() => { setDragged(null); setOver(null); }}
                  title="Drag to reorder" style={{ cursor: "grab", color: "var(--oe-text-subtle)", display: "flex", justifyContent: "center" }}>
                  <GripVertical size={16} aria-hidden="true" /></span>
                <button type="button" className="pr-icon-btn is-plain" aria-label={`Move question ${index + 1} up`} disabled={index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" className="pr-icon-btn is-plain" aria-label={`Move question ${index + 1} down`} disabled={index === questions.length - 1} onClick={() => move(index, index + 1)}><ArrowDown size={14} aria-hidden="true" /></button>
              </div>
              <span className="pr-q-num" aria-hidden="true">{index + 1}</span>
              <div>
                <label htmlFor={`question-${q.id}`} className="pr-visually-hidden">Question {index + 1}</label>
                <textarea id={`question-${q.id}`} value={q.text} maxLength={2000} placeholder="Type the question students will be asked"
                  onChange={e => updateQuestion(q.id, { text: e.target.value })} />
                {q.showKeyPoints || q.keyPoints ? <div className="pr-keypoints">
                  <label htmlFor={`points-${q.id}`}>Key points to listen for <span className="pr-hint">(optional; guides follow-up questions)</span></label>
                  <textarea id={`points-${q.id}`} value={q.keyPoints} maxLength={2000} placeholder="What a complete answer should show"
                    onChange={e => updateQuestion(q.id, { keyPoints: e.target.value })} />
                </div> : <button type="button" className="pr-btn is-small is-ghost" style={{ paddingLeft: 0 }}
                  onClick={() => updateQuestion(q.id, { showKeyPoints: true })}>+ Add key points</button>}
              </div>
              <div className="pr-q-tools">
                <button type="button" className="pr-icon-btn is-plain" aria-label={`Duplicate question ${index + 1}`}
                  onClick={() => setQuestions(current => { const next = [...current]; next.splice(index + 1, 0, { ...q, id: newId() }); return next; })}>
                  <Copy size={16} aria-hidden="true" /></button>
                <button type="button" className="pr-icon-btn is-plain" aria-label={`Delete question ${index + 1}`}
                  onClick={() => setQuestions(current => current.filter(item => item.id !== q.id))}><Trash2 size={16} aria-hidden="true" /></button>
              </div>
            </li>)}
          </ol>
          <button type="button" className="pr-btn pr-add-q" onClick={() => setQuestions(current => [...current, blankQuestion()])}>
            <Plus size={16} aria-hidden="true" />Add question</button>
        </>}

        {step === 2 && <>
          <header><div><h2 id="step-heading" ref={heading} tabIndex={-1}>Course materials</h2>
            <p className="pr-sub">Optional. The examiner keeps its follow-up questions within these materials.</p></div></header>
          <label className="pr-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); addMaterials(e.dataTransfer.files); }}>
            <Upload size={22} aria-hidden="true" style={{ color: "var(--oe-accent)" }} />
            <span><strong>Drop files or choose them</strong><span className="pr-hint"> · PDF, DOCX, PPTX or TXT</span></span>
            <span className="pr-btn is-small">Choose files</span>
            <input type="file" multiple accept={MATERIAL_TYPES} aria-label="Choose course material files" onChange={e => { addMaterials(e.target.files); e.target.value = ""; }} />
          </label>
          {materials.length > 0 && <ul className="pr-files" aria-label="Selected course materials">
            {materials.map((file, index) => <li key={`${file.name}-${index}`}>
              <FileText size={16} aria-hidden="true" /><span>{file.name} <span className="pr-hint">· {(file.size / 1024 / 1024).toFixed(2)} MB</span></span>
              <button type="button" className="pr-icon-btn is-plain" aria-label={`Remove ${file.name}`}
                onClick={() => setMaterials(current => current.filter((_, i) => i !== index))}><X size={16} aria-hidden="true" /></button>
            </li>)}
          </ul>}
          {materials.length > 0 && <p className="pr-note" style={{ marginTop: 10 }}>These upload when you create the exam.</p>}
        </>}

        {step === 3 && <>
          <header><div><h2 id="step-heading" ref={heading} tabIndex={-1}>Rubric</h2>
            <p className="pr-sub">What the AI scores against and you confirm. You can change it later; each attempt keeps the rubric it started with.</p></div></header>
          <fieldset className="pr-stack" style={{ border: 0, padding: 0, margin: "20px 0 0" }}>
            <legend className="pr-visually-hidden">Rubric</legend>
            <label className="pr-card" style={{ display: "flex", gap: 12, padding: 16, cursor: "pointer" }}>
              <input type="radio" name="rubric" checked={rubricMode === "default"} onChange={() => setRubricMode("default")} />
              <span style={{ flex: 1 }}><strong>Use the default rubric</strong>
                {defaults.length ? <ul style={{ margin: "8px 0 0", paddingLeft: 18 }} className="pr-hint">
                  {defaults.map(c => <li key={c.name}><strong>{c.name}</strong> · {c.max_score} point{c.max_score === 1 ? "" : "s"}{c.description ? ` · ${c.description}` : ""}</li>)}
                </ul> : <span className="pr-hint" style={{ display: "block" }}>Loading the default criteria…</span>}</span>
            </label>
            <label className="pr-card" style={{ display: "flex", gap: 12, padding: 16, cursor: "pointer" }}>
              <input type="radio" name="rubric" checked={rubricMode === "custom"} onChange={() => setRubricMode("custom")} />
              <span><strong>Write my own</strong><span className="pr-hint" style={{ display: "block" }}>Up to 12 criteria, each worth 1–100 points.</span></span>
            </label>
          </fieldset>
          {rubricMode === "custom" && <div className="pr-stack">
            {custom.map((c, index) => <div className="pr-rubric-row" key={index}>
              <div className="pr-field"><label htmlFor={`crit-name-${index}`}>Criterion {index + 1}</label>
                <input id={`crit-name-${index}`} value={c.name} maxLength={80} placeholder="e.g. Uses correct terminology"
                  onChange={e => setCustom(current => current.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} /></div>
              <div className="pr-field"><label htmlFor={`crit-desc-${index}`}>What earns the points <span className="pr-hint">(optional)</span></label>
                <input id={`crit-desc-${index}`} value={c.description ?? ""} maxLength={500}
                  onChange={e => setCustom(current => current.map((item, i) => i === index ? { ...item, description: e.target.value } : item))} /></div>
              <div className="pr-field"><label htmlFor={`crit-max-${index}`}>Points</label>
                <input id={`crit-max-${index}`} type="number" min={1} max={100} value={c.max_score}
                  onChange={e => setCustom(current => current.map((item, i) => i === index ? { ...item, max_score: Number(e.target.value) } : item))} /></div>
              <button type="button" className="pr-icon-btn is-plain" style={{ marginTop: 26 }} aria-label={`Remove criterion ${index + 1}`}
                disabled={custom.length === 1} onClick={() => setCustom(current => current.filter((_, i) => i !== index))}><Trash2 size={16} aria-hidden="true" /></button>
            </div>)}
            <div><button type="button" className="pr-btn is-small" disabled={custom.length >= 12}
              onClick={() => setCustom(current => [...current, { name: "", max_score: 10, description: "" }])}><Plus size={14} aria-hidden="true" />Add criterion</button>
              <span className="pr-hint" style={{ marginLeft: 12 }}>Total {customValid.reduce((sum, c) => sum + (Number(c.max_score) || 0), 0)} points</span></div>
            {customError && <p className="pr-note" role="status">{customError}</p>}
          </div>}
        </>}

        {step === 4 && <>
          <header><div><h2 id="step-heading" ref={heading} tabIndex={-1}>Review &amp; create</h2>
            <p className="pr-sub">After creating, Manage exam opens so you can add the roster, check settings and publish.</p></div></header>
          <dl className="pr-summary">
            <div><dt>Course</dt><dd>{course.trim() || "Not entered"}</dd></div>
            <div><dt>Exam name</dt><dd>{icon} {examName.trim() || "Not entered"}</dd></div>
            <div><dt>Questions</dt><dd>{filled.length || "None yet"}{filled.some(q => q.keyPoints.trim()) ? ` · ${filled.filter(q => q.keyPoints.trim()).length} with key points` : ""}</dd></div>
            <div><dt>Course materials</dt><dd>{materials.length} file{materials.length === 1 ? "" : "s"}</dd></div>
            <div><dt>Rubric</dt><dd>{rubricMode === "default" ? "Default" : "Your own"} · {rubric.length} criteria · {rubric.reduce((sum, c) => sum + Number(c.max_score || 0), 0)} points</dd></div>
          </dl>
          {filled.length === 0 && <p className="pr-alert is-warning" style={{ marginTop: 16 }}>This exam has no questions yet. You can add them later in Manage exam, but students cannot take it until you do.</p>}
        </>}
      </section>

      {error && <p role="alert" className="pr-alert is-danger" style={{ marginTop: 16 }}>{error}
        {created && <a className="pr-btn is-small" href="/professor/exams">Open My Exams</a>}</p>}
      {saving && <p role="status" className="pr-note" style={{ marginTop: 16, display: "flex", gap: 8, alignItems: "center" }}>
        <LoaderCircle size={16} className="pr-spin" aria-hidden="true" />{saving}</p>}

      <div className="pr-wizard-foot">
        {step === 0 ? <a className="pr-btn" href="/professor/exams">Cancel</a>
          : <button type="button" className="pr-btn" disabled={!!saving || created} onClick={() => go(step - 1)}>Back</button>}
        <span className="pr-note">{savedAt && !created ? `Draft kept in this browser · ${new Date(savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}</span>
        {step < 4 ? <button type="button" className="pr-btn is-primary" onClick={() => go(step + 1)}>Continue to {STEPS[step + 1].toLowerCase()}</button>
          : <button type="button" className="pr-btn is-primary save-exam-button" disabled={!!saving || created} onClick={() => void create()}>
              {saving ? "Creating…" : "Create exam"}</button>}
      </div>
    </main>
  </div>;
}
