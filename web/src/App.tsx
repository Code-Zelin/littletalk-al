import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, Volume2, Clock3, PhoneOff, RefreshCw, History } from "lucide-react";
import { EmmaAvatar } from "./components/EmmaAvatar";
import { DebugPanel } from "./components/DebugPanel";
import { LearningHistory } from "./components/LearningHistory";
import { fetchLesson, type Lesson } from "./lesson";
import { fetchLessonHistory, fetchLearningContext, type LearningContext, type LessonHistory } from "./knowledge";
import { useRealtimeTutor } from "./realtime/useRealtimeTutor";
import type { DebugOverrides, ErrorKind } from "./realtime/types";

const DEFAULT_LESSON_ID = "lesson-001";

const ERROR_COPY: Record<ErrorKind, string> = {
  mic_denied: "Please allow the microphone, then try again.",
  mic_missing: "No microphone was found. Ask a grown-up to check.",
  mic_busy: "The microphone is busy. Close other apps and try again.",
  quota_exceeded: "Emma's account needs more credit. Please ask a grown-up for help.",
  rate_limited: "Emma is busy right now. Please wait a moment and try again.",
  server_config: "Voice login failed. Ask a grown-up to check the API key and region.",
  network: "We could not reach Emma. Check the internet and try again.",
  connection_lost: "We lost Emma. Please start the lesson again.",
  unknown: "Something went wrong. Please try again."
};

function formatTime(total: number) {
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export default function App() {
  const debugOpen = useMemo(() => new URLSearchParams(window.location.search).has("debug"), []);
  const [debugOverrides, setDebugOverrides] = useState<DebugOverrides>({});
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [lessonError, setLessonError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<LessonHistory[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [learningContext, setLearningContext] = useState<LearningContext | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLesson(DEFAULT_LESSON_ID)
      .then(data => { if (!cancelled) setLesson(data); })
      .catch(err => { if (!cancelled) setLessonError(err instanceof Error ? err.message : "Could not load lesson."); });
    return () => { cancelled = true; };
  }, []);

  const tutor = useRealtimeTutor({
    lessonId: DEFAULT_LESSON_ID,
    debugOverrides: debugOpen ? debugOverrides : undefined
  });

  const loadHistory = useCallback(async () => {
    try {
      setHistoryError("");
      setHistoryLoading(true);
      const [sessions, context] = await Promise.all([
        fetchLessonHistory(10), fetchLearningContext(DEFAULT_LESSON_ID)
      ]);
      setHistory(sessions);
      setLearningContext(context);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "Could not load lesson history.");
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (showHistory || tutor.savedVersion > 0) void loadHistory();
  }, [loadHistory, showHistory, tutor.savedVersion]);

  useEffect(() => {
    if (tutor.status === "ended") setShowHistory(true);
  }, [tutor.status]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [tutor.lines]);

  const progress = ((tutor.lessonSeconds - tutor.secondsLeft) / tutor.lessonSeconds) * 100;
  const live = tutor.status === "live" || tutor.status === "reconnecting" || tutor.status === "ending";
  const words = lesson?.targetWords ?? [];

  return (
    <main className={`app-shell ${live ? "is-live" : ""}`}>
      <header className="topbar">
        <div className="brand-mark">✦</div>
        <div>
          <div className="brand-name">LittleTalk</div>
          <div className="brand-sub">Talk, wonder & discover</div>
        </div>
        <button className="parent-tag" onClick={() => setShowHistory(value => !value)}>
          <History size={18} /> {showHistory ? "收起学习记录" : "家长学习记录"}
        </button>
      </header>

      <section className="stage-card">
        <div className="stage-meta">
          <div className="topic-badge">Let’s explore</div>
          <h1 className="topic-title">{lesson ? "Talk with Emma" : "Loading…"}</h1>
          <div className="timer-block">
            <Clock3 size={28} />
            <span className="timer-digits">{formatTime(tutor.secondsLeft)}</span>
          </div>
        </div>

        <div className="progress-track big">
          <div className="progress-fill" style={{ width: `${progress}%` }} />
        </div>

        <EmmaAvatar
          state={tutor.avatarState}
          audioContext={tutor.audioContext}
          remoteStream={tutor.remoteStream}
        />

        {!live && <div className="word-row" aria-label="Story starter words">
          {words.map(word => (
            <span key={word.text}>
              {word.emoji ? <em>{word.emoji}</em> : null}
              {word.text[0].toUpperCase() + word.text.slice(1)}
            </span>
          ))}
        </div>}

        <div className="controls">
          {!live && tutor.status !== "connecting" ? (
            <button className="start-button" onClick={() => void tutor.start()} disabled={!lesson || tutor.saveStatus === "saving"}>
              <Mic size={32} /> Start talking
            </button>
          ) : tutor.status === "connecting" ? (
            <button className="start-button" disabled>Connecting…</button>
          ) : tutor.status === "reconnecting" ? (
            <button className="start-button" disabled><RefreshCw size={28} className="spin" /> Reconnecting…</button>
          ) : tutor.status === "ending" ? (
            <button className="start-button" disabled>Bye-bye…</button>
          ) : (
            <>
              <button className={`round-control ${tutor.muted ? "muted" : ""}`} onClick={tutor.toggleMute} aria-label="Toggle microphone">
                {tutor.muted ? <MicOff size={30} /> : <Mic size={30} />}
              </button>
              <button className="end-button" onClick={tutor.stop}><PhoneOff size={26} /> End</button>
              <div className="live-label"><span className="pulse" /> LIVE</div>
            </>
          )}
        </div>

        {tutor.needsTapToHear && (
          <button className="tap-to-hear" onClick={() => void tutor.unlockAudio()}>
            <Volume2 size={24} /> Tap to hear Emma
          </button>
        )}

        {(tutor.error || lessonError) && (
          <div className="error-box">
            {tutor.error ? (ERROR_COPY[tutor.error.kind] || tutor.error.message) : lessonError}
          </div>
        )}

        <p className="helper-text">Ask a grown-up to help with the microphone.</p>
        {tutor.saveStatus !== "idle" && (
          <div className={`save-status ${tutor.saveStatus}`} role="status">
            {tutor.saveStatus === "saving" ? "正在保存本次对话和课后反馈…" :
              tutor.saveStatus === "saved" ? "本次对话和反馈已保存，下一课会接着学。" : "学习记录保存遇到问题。"}
            {tutor.saveStatus === "error" && !live && <button onClick={() => void tutor.retrySave()}>重试保存</button>}
          </div>
        )}
      </section>

      {showHistory && (
        <LearningHistory history={history} context={learningContext} loading={historyLoading}
          error={historyError} onRefresh={() => void loadHistory()} />
      )}

      <section className="conversation-card">
        <div className="conversation-head">
          <h2>Our talk</h2>
          <Volume2 size={28} />
        </div>
        <div className="conversation-list">
          {tutor.lines.length === 0 ? (
            <div className="empty-state">Emma will talk with you here.</div>
          ) : (
            tutor.lines.filter(line => line.text.trim() || line.pending).map(line => (
              <div className={`chat-line ${line.speaker === "You" ? "child-line" : ""} ${line.interrupted ? "interrupted" : ""}`} key={line.id}>
                <span className="speaker">{line.speaker === "Emma" ? "Emma" : "You"}</span>
                <p>{line.text || (line.pending ? "…" : "")}{line.text && line.pending ? "…" : ""}{line.interrupted ? " (oops)" : ""}</p>
              </div>
            ))
          )}
          <div ref={chatEndRef} />
        </div>
      </section>

      <DebugPanel open={debugOpen} value={debugOverrides} onChange={setDebugOverrides} />
      <footer>Made for little learners</footer>
    </main>
  );
}
