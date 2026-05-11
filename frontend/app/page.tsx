"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// ─────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────
type Role = "user" | "assistant" | "system";
type UploadMode = "file" | "text";

interface Message {
  id: string;
  role: Role;
  content: string;
  score?: number;
  feedback?: string;
  strengths?: string;
}

interface Toast {
  id: string;
  message: string;
  type: "error" | "success" | "info";
}

// ─────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────
const API_BASE = "http://localhost:8000";
const TOTAL_QUESTIONS = 5;
const MAX_SCORE = TOTAL_QUESTIONS * 10;

// ─────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────
function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

// ─────────────────────────────────────────────
// Sub-components
// ─────────────────────────────────────────────

/** Animated typing indicator */
function TypingIndicator() {
  return (
    <div className="flex justify-start animate-fade-in">
      <div className="flex items-center gap-1 px-5 py-3 rounded-2xl rounded-bl-none glass-card">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </div>
    </div>
  );
}

/** Toast notification */
function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const colors: Record<Toast["type"], string> = {
    error:   "border-red-500/60 bg-red-950/70",
    success: "border-green-500/60 bg-green-950/70",
    info:    "border-[#FF6B00]/60 bg-orange-950/70",
  };
  const icons: Record<Toast["type"], string> = {
    error: "✕", success: "✓", info: "ℹ",
  };

  return (
    <div
      className={`toast flex items-start gap-3 px-4 py-3 rounded-xl border backdrop-blur-xl shadow-2xl max-w-sm ${colors[toast.type]}`}
    >
      <span className="text-sm font-bold mt-0.5 shrink-0">{icons[toast.type]}</span>
      <p className="text-sm text-white/90 leading-snug flex-1">{toast.message}</p>
      <button
        onClick={() => onDismiss(toast.id)}
        className="text-white/40 hover:text-white/80 transition-colors text-xs shrink-0 mt-0.5"
        aria-label="Dismiss notification"
      >
        ✕
      </button>
    </div>
  );
}

/** AI avatar — pulsing orange circle */
function AIAvatar({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: "w-8 h-8 text-xs", md: "w-11 h-11 text-sm", lg: "w-16 h-16 text-lg" };
  return (
    <div
      className={`${sizes[size]} rounded-full bg-gradient-to-br from-[#FF6B00] to-[#FF3D00] flex items-center justify-center font-bold text-white animate-pulse-glow shrink-0`}
      aria-hidden="true"
    >
      AI
    </div>
  );
}

/** Progress dots */
function ProgressDots({ current, total }: { current: number; total: number }) {
  return (
    <div className="flex gap-2 items-center" aria-label={`Question ${current} of ${total}`}>
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className={`rounded-full transition-all duration-500 ${
            i < current
              ? "w-3 h-3 bg-[#FF6B00] shadow-[0_0_8px_#FF6B00]"
              : i === current
              ? "w-3 h-3 bg-[#FF6B00]/50 border border-[#FF6B00]"
              : "w-2 h-2 bg-white/15"
          }`}
        />
      ))}
    </div>
  );
}

/** Score bar */
function ScoreBar({ score, max }: { score: number; max: number }) {
  const pct = clamp(Math.round((score / max) * 100), 0, 100);
  const color =
    pct >= 70 ? "#22c55e" : pct >= 40 ? "#FF6B00" : "#ef4444";

  return (
    <div className="w-full">
      <div className="flex justify-between text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>
        <span>Score</span>
        <span style={{ color }}>{score} / {max}</span>
      </div>
      <div className="h-2 rounded-full bg-white/10 overflow-hidden">
        <div
          className="h-full rounded-full score-bar-fill transition-all duration-700"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${color}, ${color}cc)`,
            boxShadow: `0 0 8px ${color}88`,
            "--bar-width": `${pct}%`,
          } as React.CSSProperties}
        />
      </div>
    </div>
  );
}

/** Loading spinner */
function Spinner() {
  return (
    <div
      className="w-5 h-5 rounded-full border-2 border-white/20 border-t-[#FF6B00] animate-spin-slow"
      aria-label="Loading"
    />
  );
}

// ─────────────────────────────────────────────
// Upload Screen
// ─────────────────────────────────────────────
interface UploadScreenProps {
  onStarted: (sessionId: string, firstQuestion: string) => void;
  addToast: (msg: string, type: Toast["type"]) => void;
}

function UploadScreen({ onStarted, addToast }: UploadScreenProps) {
  const [mode, setMode] = useState<UploadMode>("file");
  const [resumeText, setResumeText] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const validateFile = (f: File): string | null => {
    if (!f.name.toLowerCase().endsWith(".pdf")) return "Only PDF files are accepted.";
    if (f.size > 5 * 1024 * 1024) return "File must be under 5 MB.";
    return null;
  };

  const handleFileDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const err = validateFile(f);
    if (err) { addToast(err, "error"); return; }
    setSelectedFile(f);
  }, [addToast]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const err = validateFile(f);
    if (err) { addToast(err, "error"); return; }
    setSelectedFile(f);
  };

  const handleStart = async () => {
    if (loading) return;

    if (mode === "file" && !selectedFile) {
      addToast("Please select a PDF resume first.", "error");
      return;
    }
    if (mode === "text" && resumeText.trim().length < 50) {
      addToast("Please paste your resume text (at least 50 characters).", "error");
      return;
    }

    setLoading(true);
    try {
      const formData = new FormData();
      if (mode === "file" && selectedFile) {
        formData.append("file", selectedFile);
      } else {
        formData.append("resume", resumeText.trim());
      }

      const res = await fetch(`${API_BASE}/upload`, { method: "POST", body: formData });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Server error ${res.status}`);
      }
      const data = await res.json();
      onStarted(data.session_id, data.first_question);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to start interview.";
      addToast(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-12 animate-fade-in">
      {/* Header */}
      <div className="text-center mb-10">
        <div className="flex items-center justify-center gap-3 mb-4">
          <AIAvatar size="lg" />
          <div className="text-left">
            <h1 className="text-3xl font-bold text-white tracking-tight">
              AI Interview System
            </h1>
            <p className="text-sm mt-0.5" style={{ color: "var(--text-secondary)" }}>
              Powered by GPT-4o · Resume Intelligence
            </p>
          </div>
        </div>
        <p className="text-base max-w-md mx-auto" style={{ color: "var(--text-secondary)" }}>
          Upload your resume and get a personalised technical interview with real-time scoring.
        </p>
      </div>

      {/* Card */}
      <div className="glass-card w-full max-w-lg p-8 shadow-2xl">
        {/* Tabs */}
        <div className="flex rounded-xl overflow-hidden border mb-6" style={{ borderColor: "var(--border)" }}>
          {(["file", "text"] as UploadMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex-1 py-2.5 text-sm font-medium transition-all duration-200 ${
                mode === m
                  ? "bg-[#FF6B00] text-white shadow-[0_0_12px_rgba(255,107,0,0.4)]"
                  : "text-white/50 hover:text-white/80"
              }`}
            >
              {m === "file" ? "📄 Upload PDF" : "📝 Paste Text"}
            </button>
          ))}
        </div>

        {/* File drop zone */}
        {mode === "file" && (
          <div
            className={`drop-zone ${dragOver ? "drag-over" : ""} flex flex-col items-center justify-center gap-3 py-10 px-6 cursor-pointer mb-4`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleFileDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            aria-label="Drop PDF here or click to browse"
            onKeyDown={(e) => e.key === "Enter" && fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf"
              className="hidden"
              onChange={handleFileSelect}
            />
            <div className="text-4xl">{selectedFile ? "✅" : "📂"}</div>
            {selectedFile ? (
              <div className="text-center">
                <p className="text-sm font-semibold text-[#FF6B00]">{selectedFile.name}</p>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                  {(selectedFile.size / 1024).toFixed(1)} KB · Click to change
                </p>
              </div>
            ) : (
              <div className="text-center">
                <p className="text-sm font-medium text-white/70">
                  Drag & drop your PDF here
                </p>
                <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>
                  or click to browse · Max 5 MB
                </p>
              </div>
            )}
          </div>
        )}

        {/* Text area */}
        {mode === "text" && (
          <textarea
            className="w-full h-48 rounded-xl px-4 py-3 text-sm resize-none mb-4 focus:outline-none transition-all duration-200"
            style={{
              background: "var(--bg-input)",
              border: "1px solid var(--border)",
              color: "var(--text-primary)",
            }}
            placeholder="Paste your resume text here…&#10;&#10;Include your skills, experience, education, and projects for the best results."
            value={resumeText}
            onChange={(e) => setResumeText(e.target.value)}
            onFocus={(e) => (e.target.style.borderColor = "var(--accent)")}
            onBlur={(e) => (e.target.style.borderColor = "var(--border)")}
          />
        )}

        {/* Start button */}
        <button
          onClick={handleStart}
          disabled={loading}
          className="w-full py-3.5 rounded-xl font-semibold text-white transition-all duration-200 flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
          style={{
            background: loading ? "#FF6B0099" : "#FF6B00",
            boxShadow: loading ? "none" : "var(--accent-glow)",
          }}
        >
          {loading ? (
            <>
              <Spinner />
              <span>Analysing Resume…</span>
            </>
          ) : (
            <>
              <span>Start Interview</span>
              <span>→</span>
            </>
          )}
        </button>
      </div>

      {/* Footer hint */}
      <p className="mt-6 text-xs text-center" style={{ color: "var(--text-muted)" }}>
        5 personalised questions · Real-time scoring · Voice input supported
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────
// Completion Screen
// ─────────────────────────────────────────────
interface CompletionScreenProps {
  finalScore: number;
  onRestart: () => void;
}

function CompletionScreen({ finalScore, onRestart }: CompletionScreenProps) {
  const pct = clamp(Math.round((finalScore / MAX_SCORE) * 100), 0, 100);
  const grade =
    pct >= 80 ? { label: "Excellent", color: "#22c55e" } :
    pct >= 60 ? { label: "Good",      color: "#FF6B00" } :
    pct >= 40 ? { label: "Fair",      color: "#eab308" } :
                { label: "Needs Work", color: "#ef4444" };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: "rgba(8,11,20,0.95)", backdropFilter: "blur(20px)" }}>
      <div className="glass-card w-full max-w-md p-10 text-center animate-slide-up shadow-2xl">
        {/* Trophy */}
        <div className="text-6xl mb-4">🏆</div>

        <h2 className="text-2xl font-bold text-white mb-1">Interview Complete!</h2>
        <p className="text-sm mb-8" style={{ color: "var(--text-secondary)" }}>
          Here's how you performed across all 5 questions.
        </p>

        {/* Score circle */}
        <div className="relative w-36 h-36 mx-auto mb-6">
          <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="10" />
            <circle
              cx="60" cy="60" r="52" fill="none"
              stroke={grade.color}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={`${2 * Math.PI * 52}`}
              strokeDashoffset={`${2 * Math.PI * 52 * (1 - pct / 100)}`}
              style={{ transition: "stroke-dashoffset 1.2s cubic-bezier(0.4,0,0.2,1)", filter: `drop-shadow(0 0 6px ${grade.color})` }}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-3xl font-bold shimmer-text">{finalScore}</span>
            <span className="text-xs" style={{ color: "var(--text-muted)" }}>/ {MAX_SCORE}</span>
          </div>
        </div>

        {/* Grade badge */}
        <div
          className="inline-block px-4 py-1.5 rounded-full text-sm font-semibold mb-6"
          style={{ background: `${grade.color}22`, color: grade.color, border: `1px solid ${grade.color}55` }}
        >
          {grade.label} · {pct}%
        </div>

        {/* Score bar */}
        <div className="mb-8">
          <ScoreBar score={finalScore} max={MAX_SCORE} />
        </div>

        <button
          onClick={onRestart}
          className="w-full py-3 rounded-xl font-semibold text-white transition-all duration-200"
          style={{ background: "#FF6B00", boxShadow: "var(--accent-glow)" }}
        >
          Start New Interview
        </button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// Interview Screen
// ─────────────────────────────────────────────
interface InterviewScreenProps {
  messages: Message[];
  loading: boolean;
  input: string;
  setInput: (v: string) => void;
  onSend: () => void;
  onVoice: () => void;
  recording: boolean;
  questionIndex: number;
  currentScore: number;
  sessionId: string;
  isCompleted: boolean;
  finalScore: number;
  onRestart: () => void;
}

function InterviewScreen({
  messages, loading, input, setInput, onSend, onVoice, recording,
  questionIndex, currentScore, sessionId, isCompleted, finalScore, onRestart,
}: InterviewScreenProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };

  return (
    <div className="flex h-screen overflow-hidden">
      {/* ── LEFT SIDEBAR ── */}
      <aside
        className="hidden md:flex flex-col w-64 shrink-0 p-6 gap-6 border-r"
        style={{ background: "var(--bg-panel)", borderColor: "var(--border)", backdropFilter: "blur(18px)" }}
      >
        {/* Logo */}
        <div className="flex items-center gap-3">
          <AIAvatar size="md" />
          <div>
            <p className="text-sm font-bold text-white leading-tight">AI Interviewer</p>
            <p className="text-xs" style={{ color: "var(--text-muted)" }}>GPT-4o Powered</p>
          </div>
        </div>

        <div className="h-px" style={{ background: "var(--border)" }} />

        {/* Progress */}
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest mb-3" style={{ color: "var(--text-muted)" }}>
            Progress
          </p>
          <p className="text-lg font-bold text-white mb-3">
            Question{" "}
            <span style={{ color: "var(--accent)" }}>{Math.min(questionIndex + 1, TOTAL_QUESTIONS)}</span>
            {" "}/ {TOTAL_QUESTIONS}
          </p>
          <ProgressDots current={questionIndex} total={TOTAL_QUESTIONS} />
        </div>

        <div className="h-px" style={{ background: "var(--border)" }} />

        {/* Score HUD */}
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest mb-3" style={{ color: "var(--text-muted)" }}>
            Live Score
          </p>
          <ScoreBar score={currentScore} max={MAX_SCORE} />
        </div>

        <div className="h-px" style={{ background: "var(--border)" }} />

        {/* Session info */}
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest mb-2" style={{ color: "var(--text-muted)" }}>
            Session
          </p>
          <p className="text-xs font-mono break-all" style={{ color: "var(--text-muted)" }}>
            {sessionId.slice(0, 18)}…
          </p>
        </div>

        {/* Restart */}
        <div className="mt-auto">
          <button
            onClick={onRestart}
            className="w-full py-2 rounded-lg text-xs font-medium transition-all duration-200 border"
            style={{
              borderColor: "var(--border-accent)",
              color: "var(--accent)",
              background: "var(--accent-dim)",
            }}
          >
            ↩ New Interview
          </button>
        </div>
      </aside>

      {/* ── MAIN AREA ── */}
      <div className="flex flex-col flex-1 min-w-0">
        {/* Header bar */}
        <header
          className="flex items-center justify-between px-6 py-4 border-b shrink-0"
          style={{ background: "var(--bg-panel)", borderColor: "var(--border)", backdropFilter: "blur(18px)" }}
        >
          <div>
            <h1 className="text-sm font-semibold tracking-widest uppercase text-white">
              Interview Mode
            </h1>
            <div className="mt-1.5 h-0.5 w-16 rounded-full" style={{ background: "#FF6B00", boxShadow: "0 0 10px #FF6B00" }} />
          </div>
          {/* Mobile score */}
          <div className="md:hidden text-xs font-semibold" style={{ color: "var(--accent)" }}>
            {currentScore} / {MAX_SCORE} pts
          </div>
        </header>

        {/* Chat messages */}
        <div className="flex-1 overflow-y-auto px-4 md:px-8 py-6 space-y-5">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex gap-3 animate-fade-in ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {msg.role === "assistant" && <AIAvatar size="sm" />}

              <div className="flex flex-col gap-1 max-w-[75%]">
                <div
                  className={`px-5 py-3.5 text-sm leading-relaxed rounded-2xl ${
                    msg.role === "user"
                      ? "rounded-br-none text-white"
                      : "rounded-bl-none"
                  }`}
                  style={
                    msg.role === "user"
                      ? {
                          background: "linear-gradient(135deg, #FF6B00, #FF3D00)",
                          boxShadow: "0 4px 20px rgba(255,107,0,0.30)",
                        }
                      : {
                          background: "var(--bg-card)",
                          border: "1px solid var(--border)",
                          color: "var(--text-primary)",
                        }
                  }
                >
                  {msg.content}
                </div>

                {/* Feedback pill (for user messages that have evaluation) */}
                {msg.role === "user" && msg.feedback && (
                  <div
                    className="self-end text-xs px-3 py-1.5 rounded-lg max-w-xs"
                    style={{ background: "rgba(255,107,0,0.10)", border: "1px solid rgba(255,107,0,0.25)", color: "var(--text-secondary)" }}
                  >
                    {msg.score !== undefined && (
                      <span className="font-semibold mr-1" style={{ color: "var(--accent)" }}>
                        +{msg.score}/10
                      </span>
                    )}
                    {msg.feedback}
                  </div>
                )}
              </div>

              {msg.role === "user" && (
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                  style={{ background: "rgba(255,107,0,0.20)", color: "var(--accent)", border: "1px solid rgba(255,107,0,0.35)" }}
                  aria-hidden="true"
                >
                  U
                </div>
              )}
            </div>
          ))}

          {loading && <TypingIndicator />}
          <div ref={bottomRef} />
        </div>

        {/* ── INPUT DOCK ── */}
        <div
          className="shrink-0 px-4 md:px-8 py-4 border-t"
          style={{
            background: "var(--bg-panel)",
            borderColor: "var(--border)",
            backdropFilter: "blur(18px)",
            boxShadow: "0 -8px 30px rgba(0,0,0,0.5)",
          }}
        >
          <div
            className="flex items-end gap-3 rounded-2xl px-4 py-3"
            style={{ background: "var(--bg-input)", border: "1px solid var(--border)" }}
          >
            <textarea
              className="flex-1 bg-transparent text-sm resize-none focus:outline-none min-h-[40px] max-h-32"
              style={{ color: "var(--text-primary)" }}
              placeholder="Type your answer… (Enter to send, Shift+Enter for new line)"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={loading}
              aria-label="Your answer"
            />

            {/* Voice button */}
            <button
              onClick={onVoice}
              disabled={loading}
              title={recording ? "Recording… click to stop" : "Start voice input"}
              aria-label={recording ? "Stop recording" : "Start voice input"}
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200 disabled:opacity-50"
              style={{
                background: recording ? "#dc2626" : "#7c3aed",
                boxShadow: recording ? "0 0 14px rgba(220,38,38,0.6)" : "0 0 10px rgba(124,58,237,0.4)",
              }}
            >
              {recording ? (
                <span className="w-3 h-3 rounded-sm bg-white animate-pulse" />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                  <path d="M12 1a4 4 0 0 1 4 4v7a4 4 0 0 1-8 0V5a4 4 0 0 1 4-4zm-1 18.93V22h2v-2.07A8.001 8.001 0 0 0 20 12h-2a6 6 0 0 1-12 0H4a8.001 8.001 0 0 0 7 7.93z"/>
                </svg>
              )}
            </button>

            {/* Send button */}
            <button
              onClick={onSend}
              disabled={loading || !input.trim()}
              aria-label="Send answer"
              className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: "#FF6B00",
                boxShadow: input.trim() ? "var(--accent-glow-sm)" : "none",
              }}
            >
              {loading ? (
                <Spinner />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                  <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
                </svg>
              )}
            </button>
          </div>

          {recording && (
            <p className="text-xs text-center mt-2 animate-pulse" style={{ color: "#dc2626" }}>
              🔴 Recording… speak your answer
            </p>
          )}
        </div>
      </div>

      {/* Completion overlay */}
      {isCompleted && (
        <CompletionScreen finalScore={finalScore} onRestart={onRestart} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Root Page Component
// ─────────────────────────────────────────────
export default function Home() {
  // ── State ──
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [interviewStarted, setInterviewStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [currentScore, setCurrentScore] = useState(0);
  const [isCompleted, setIsCompleted] = useState(false);
  const [finalScore, setFinalScore] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const recognitionRef = useRef<SpeechRecognition | null>(null);

  // ── Toast helpers ──
  const addToast = useCallback((message: string, type: Toast["type"] = "info") => {
    const id = uid();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // ── TTS ──
  const speak = useCallback((text: string) => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  }, []);

  // ── Upload complete → start interview ──
  const handleInterviewStarted = useCallback(
    (sid: string, firstQuestion: string) => {
      setSessionId(sid);
      setInterviewStarted(true);
      setQuestionIndex(0);
      setCurrentScore(0);
      setMessages([
        {
          id: uid(),
          role: "assistant",
          content: firstQuestion,
        },
      ]);
      speak(firstQuestion);
    },
    [speak]
  );

  // ── Send answer ──
  const sendMessage = useCallback(async () => {
    const trimmed = input.trim();
    if (!trimmed || loading || !sessionId) return;

    const userMsg: Message = { id: uid(), role: "user", content: trimmed };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, answer: trimmed }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Server error ${res.status}`);
      }

      const data = await res.json();

      // Attach evaluation to the user message
      setMessages((prev) =>
        prev.map((m) =>
          m.id === userMsg.id
            ? { ...m, score: data.score !== undefined ? data.score - currentScore : undefined, feedback: data.feedback }
            : m
        )
      );

      if (data.completed) {
        setIsCompleted(true);
        setFinalScore(data.final_score ?? 0);
        setCurrentScore(data.final_score ?? 0);
        const doneMsg: Message = {
          id: uid(),
          role: "assistant",
          content: `Interview complete! Your final score is ${data.final_score} / ${MAX_SCORE}. Well done!`,
        };
        setMessages((prev) => [...prev, doneMsg]);
        speak(doneMsg.content);
      } else {
        const nextQ: Message = { id: uid(), role: "assistant", content: data.next_question };
        setMessages((prev) => [...prev, nextQ]);
        speak(data.next_question);
        setQuestionIndex((i) => i + 1);
        if (data.score !== undefined) setCurrentScore(data.score);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to submit answer.";
      addToast(msg, "error");
      const errMsg: Message = {
        id: uid(),
        role: "system",
        content: `⚠️ ${msg}`,
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
    }
  }, [input, loading, sessionId, currentScore, speak, addToast]);

  // ── Voice input ──
  const handleVoice = useCallback(() => {
    if (recording) {
      recognitionRef.current?.stop();
      setRecording(false);
      return;
    }

    const SpeechRecognitionAPI =
      (window as unknown as Record<string, unknown>).SpeechRecognition as typeof SpeechRecognition | undefined ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition as typeof SpeechRecognition | undefined;

    if (!SpeechRecognitionAPI) {
      addToast("Voice input is not supported in this browser.", "error");
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.lang = "en-US";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => setRecording(true);
      recognition.onend = () => setRecording(false);
      recognition.onerror = (e: SpeechRecognitionErrorEvent) => {
        setRecording(false);
        if (e.error !== "aborted") {
          addToast(`Voice error: ${e.error}`, "error");
        }
      };
      recognition.onresult = (e: SpeechRecognitionEvent) => {
        const transcript = e.results[0][0].transcript;
        setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      addToast("Could not start voice recognition.", "error");
    }
  }, [recording, addToast]);

  // ── Restart ──
  const handleRestart = useCallback(() => {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.stop();
    setMessages([]);
    setInput("");
    setSessionId(null);
    setInterviewStarted(false);
    setLoading(false);
    setQuestionIndex(0);
    setCurrentScore(0);
    setIsCompleted(false);
    setFinalScore(0);
  }, []);

  // ── Render ──
  return (
    <>
      {/* Toast container */}
      <div
        className="fixed top-4 right-4 z-[100] flex flex-col gap-2"
        aria-live="polite"
        aria-atomic="false"
      >
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismissToast} />
        ))}
      </div>

      {!interviewStarted ? (
        <UploadScreen onStarted={handleInterviewStarted} addToast={addToast} />
      ) : (
        <InterviewScreen
          messages={messages}
          loading={loading}
          input={input}
          setInput={setInput}
          onSend={sendMessage}
          onVoice={handleVoice}
          recording={recording}
          questionIndex={questionIndex}
          currentScore={currentScore}
          sessionId={sessionId!}
          isCompleted={isCompleted}
          finalScore={finalScore}
          onRestart={handleRestart}
        />
      )}
    </>
  );
}
