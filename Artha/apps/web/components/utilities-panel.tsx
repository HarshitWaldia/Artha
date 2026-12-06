"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Calculator,
  Clock,
  Copy,
  Download,
  Palette,
  Pause,
  Play,
  QrCode,
  RotateCcw,
} from "lucide-react";
import {
  UNIT_CATEGORIES,
  convertUnit,
  evaluateExpression,
  formatDurationMs,
  generateQrMatrix,
  getContrastRatio,
  hexToRgb,
  normalizeHexColor,
  rgbToHsl,
  type QrErrorLevel,
  type UnitCategoryId,
} from "@artha/shared";

type UtilityTab = "calculator" | "timer" | "converter" | "qr" | "color";

const TOOL_TABS: Array<{ id: UtilityTab; label: string; icon: typeof Calculator }> = [
  { id: "calculator", label: "Calculator", icon: Calculator },
  { id: "timer", label: "Timers & Pomodoro", icon: Clock },
  { id: "converter", label: "Unit Converter", icon: ArrowLeftRight },
  { id: "qr", label: "QR Generator", icon: QrCode },
  { id: "color", label: "Color Picker", icon: Palette },
];

const CALC_KEYS = [
  "C", "(", ")", "÷",
  "7", "8", "9", "×",
  "4", "5", "6", "-",
  "1", "2", "3", "+",
  "0", ".", "%", "=",
];

const COLOR_PRESETS = [
  "#a895ff",
  "#7864df",
  "#8bc5ff",
  "#8ed8ad",
  "#f1c27d",
  "#ff969e",
  "#f4f4f5",
  "#14151d",
];

export function UtilitiesPanel() {
  const [tool, setTool] = useState<UtilityTab>("calculator");
  const [copiedBanner, setCopiedBanner] = useState<string | null>(null);

  const notifyCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBanner(`Copied ${label}`);
      setTimeout(() => setCopiedBanner(null), 1800);
    } catch {
      setCopiedBanner("Copy unavailable in this browser context");
    }
  };

  // ─── 1. Calculator State ──────────────────────────────────────────────────
  const [expr, setExpr] = useState("");
  const [calcResult, setCalcResult] = useState<string>("0");
  const [calcError, setCalcError] = useState<string | null>(null);
  const [calcHistory, setCalcHistory] = useState<Array<{ expr: string; result: string }>>([]);

  const runCalculation = (input = expr) => {
    if (!input.trim()) return;
    try {
      const value = evaluateExpression(input);
      const formatted = String(value);
      setCalcResult(formatted);
      setCalcError(null);
      setCalcHistory((prev) => [{ expr: input, result: formatted }, ...prev].slice(0, 8));
    } catch (err: unknown) {
      setCalcError(err instanceof Error ? err.message : "Invalid expression");
    }
  };

  const handleCalcKey = (key: string) => {
    setCalcError(null);
    if (key === "C") {
      setExpr("");
      setCalcResult("0");
      return;
    }
    if (key === "=") {
      runCalculation();
      return;
    }
    setExpr((prev) => prev + key);
  };

  // ─── 2. Timers & Pomodoro State ───────────────────────────────────────────
  const [timerMode, setTimerMode] = useState<"pomodoro" | "countdown" | "stopwatch">("pomodoro");
  const [pomoPhase, setPomoPhase] = useState<"focus" | "short" | "long">("focus");
  const [pomoSessions, setPomoSessions] = useState(0);
  const [customMinutes, setCustomMinutes] = useState("10");
  const [remainingMs, setRemainingMs] = useState(25 * 60 * 1000);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);
  const [laps, setLaps] = useState<number[]>([]);

  useEffect(() => {
    if (!timerRunning) return;
    let lastTick = Date.now();

    const id = setInterval(() => {
      const now = Date.now();
      const delta = now - lastTick;
      lastTick = now;

      if (timerMode === "stopwatch") {
        setElapsedMs((prev) => prev + delta);
      } else {
        setRemainingMs((prev) => {
          const next = prev - delta;
          if (next <= 0) {
            setTimerRunning(false);
            if (timerMode === "pomodoro" && pomoPhase === "focus") {
              setPomoSessions((s) => s + 1);
            }
            return 0;
          }
          return next;
        });
      }
    }, 200);

    return () => clearInterval(id);
  }, [timerRunning, timerMode, pomoPhase]);

  const switchTimerMode = (mode: "pomodoro" | "countdown" | "stopwatch") => {
    setTimerRunning(false);
    setTimerMode(mode);
    if (mode === "pomodoro") {
      setPomoPhase("focus");
      setRemainingMs(25 * 60 * 1000);
    } else if (mode === "countdown") {
      const mins = Math.max(1, Number(customMinutes) || 10);
      setRemainingMs(mins * 60 * 1000);
    } else {
      setElapsedMs(0);
      setLaps([]);
    }
  };

  const selectPomoPhase = (phase: "focus" | "short" | "long") => {
    setTimerRunning(false);
    setPomoPhase(phase);
    const minutes = phase === "focus" ? 25 : phase === "short" ? 5 : 15;
    setRemainingMs(minutes * 60 * 1000);
  };

  const resetCurrentTimer = () => {
    setTimerRunning(false);
    if (timerMode === "pomodoro") {
      const minutes = pomoPhase === "focus" ? 25 : pomoPhase === "short" ? 5 : 15;
      setRemainingMs(minutes * 60 * 1000);
    } else if (timerMode === "countdown") {
      const mins = Math.max(1, Number(customMinutes) || 10);
      setRemainingMs(mins * 60 * 1000);
    } else {
      setElapsedMs(0);
      setLaps([]);
    }
  };

  // ─── 3. Unit Converter State ──────────────────────────────────────────────
  const [unitCat, setUnitCat] = useState<UnitCategoryId>("length");
  const [unitValue, setUnitValue] = useState("1");
  const [fromUnit, setFromUnit] = useState("km");
  const [toUnit, setToUnit] = useState("mi");

  const activeCategory = useMemo(
    () => UNIT_CATEGORIES.find((c) => c.id === unitCat)!,
    [unitCat]
  );

  const changeUnitCategory = (nextCat: UnitCategoryId) => {
    setUnitCat(nextCat);
    const cat = UNIT_CATEGORIES.find((c) => c.id === nextCat)!;
    setFromUnit(cat.units[0].id);
    setToUnit(cat.units[Math.min(1, cat.units.length - 1)].id);
  };

  const convertedOutput = useMemo(() => {
    const num = Number(unitValue);
    if (unitValue.trim() === "" || !Number.isFinite(num)) return "—";
    try {
      return String(convertUnit(unitCat, num, fromUnit, toUnit));
    } catch {
      return "—";
    }
  }, [unitCat, unitValue, fromUnit, toUnit]);

  // ─── 4. QR Generator State ────────────────────────────────────────────────
  const [qrInput, setQrInput] = useState("https://artha.app");
  const [qrLevel, setQrLevel] = useState<QrErrorLevel>("M");

  const qrState = useMemo(() => {
    try {
      return { matrix: generateQrMatrix(qrInput, qrLevel), error: null };
    } catch (err: unknown) {
      return {
        matrix: null,
        error: err instanceof Error ? err.message : "Could not generate QR code",
      };
    }
  }, [qrInput, qrLevel]);

  const downloadQrPng = () => {
    if (!qrState.matrix) return;
    const matrix = qrState.matrix;
    const scale = 8;
    const quiet = 4;
    const size = (matrix.length + quiet * 2) * scale;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#0c0d12";
    matrix.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (dark) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
      })
    );
    const link = document.createElement("a");
    link.download = "artha-qr.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  // ─── 5. Color Picker State ────────────────────────────────────────────────
  const [colorHexInput, setColorHexInput] = useState("#a895ff");
  const normalizedHex = normalizeHexColor(colorHexInput) ?? "#a895ff";
  const rgb = hexToRgb(normalizedHex)!;
  const hsl = rgbToHsl(rgb);
  const darkBgContrast = getContrastRatio(rgb, { r: 12, g: 13, b: 18 });
  const lightBgContrast = getContrastRatio(rgb, { r: 255, g: 255, b: 255 });

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 18, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h1 style={{ margin: "0 0 6px", fontSize: 28 }}>Utilities</h1>
          <p className="intro">Everyday offline-ready tools — calculator, timers, unit converter, QR, and colors.</p>
        </div>
        {copiedBanner && <span className="sync-pill up_to_date">{copiedBanner}</span>}
      </div>

      <div className="filter-row" role="tablist" aria-label="Utility tools">
        {TOOL_TABS.map(({ id, label, icon: Icon }) => (
          <button
            type="button"
            role="tab"
            aria-selected={tool === id}
            key={id}
            className={`chip ${tool === id ? "active" : ""}`}
            style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "7px 14px" }}
            onClick={() => setTool(id)}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      {/* ─── Calculator ─────────────────────────────────────────────────── */}
      {tool === "calculator" && (
        <div className="util-grid">
          <div className="util-card">
            <div className="calc-display">
              <input
                className="calc-expr-input"
                value={expr}
                onChange={(e) => {
                  setExpr(e.target.value);
                  setCalcError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runCalculation();
                  }
                }}
                placeholder="Type e.g. (125 * 4) / 5"
                aria-label="Calculator expression"
              />
              <div className="calc-result-row">
                <span className="calc-result">{calcError ? calcError : calcResult}</span>
                {!calcError && (
                  <button type="button" className="icon-btn" title="Copy result" aria-label="Copy result" onClick={() => notifyCopy(calcResult, "result")}>
                    <Copy size={13} />
                  </button>
                )}
              </div>
            </div>

            <div className="calc-pad">
              {CALC_KEYS.map((key) => {
                const isOp = ["÷", "×", "-", "+", "%", "(", ")"].includes(key);
                const isEquals = key === "=";
                const isClear = key === "C";
                return (
                  <button
                    type="button"
                    key={key}
                    className={`calc-key ${isEquals ? "primary" : isOp ? "op" : isClear ? "clear" : ""}`}
                    onClick={() => handleCalcKey(key)}
                  >
                    {key}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="util-card">
            <h3 className="note-card-title" style={{ marginBottom: 12 }}>Recent calculations</h3>
            {calcHistory.length === 0 ? (
              <p className="intro">Evaluate an expression to keep a quick history here.</p>
            ) : (
              <div className="list">
                {calcHistory.map((item, idx) => (
                  <button
                    type="button"
                    key={`${item.expr}-${idx}`}
                    className="item"
                    onClick={() => {
                      setExpr(item.expr);
                      setCalcResult(item.result);
                      setCalcError(null);
                    }}
                  >
                    <span className="itemtext">
                      <b>{item.expr}</b>
                      <small>= {item.result}</small>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── Timers & Pomodoro ──────────────────────────────────────────── */}
      {tool === "timer" && (
        <div className="util-card" style={{ maxWidth: 580 }}>
          <div className="filter-row">
            {(
              [
                ["pomodoro", "Pomodoro"],
                ["countdown", "Countdown"],
                ["stopwatch", "Stopwatch"],
              ] as const
            ).map(([m, label]) => (
              <button
                type="button"
                key={m}
                className={`chip ${timerMode === m ? "active" : ""}`}
                onClick={() => switchTimerMode(m)}
              >
                {label}
              </button>
            ))}
          </div>

          {timerMode === "pomodoro" && (
            <div className="filter-row">
              <button type="button" className={`chip ${pomoPhase === "focus" ? "active" : ""}`} onClick={() => selectPomoPhase("focus")}>Focus (25m)</button>
              <button type="button" className={`chip ${pomoPhase === "short" ? "active" : ""}`} onClick={() => selectPomoPhase("short")}>Short Break (5m)</button>
              <button type="button" className={`chip ${pomoPhase === "long" ? "active" : ""}`} onClick={() => selectPomoPhase("long")}>Long Break (15m)</button>
            </div>
          )}

          {timerMode === "countdown" && (
            <div className="url-row" style={{ marginBottom: 14 }}>
              <input
                type="number"
                min={1}
                max={600}
                className="modal-input"
                style={{ width: 120 }}
                value={customMinutes}
                onChange={(e) => {
                  setCustomMinutes(e.target.value);
                  if (!timerRunning) {
                    const mins = Math.max(1, Number(e.target.value) || 1);
                    setRemainingMs(mins * 60 * 1000);
                  }
                }}
                aria-label="Countdown minutes"
              />
              <small style={{ color: "#858695" }}>minutes</small>
              {[1, 5, 15, 30].map((m) => (
                <button
                  type="button"
                  key={m}
                  className="chip"
                  onClick={() => {
                    setTimerRunning(false);
                    setCustomMinutes(String(m));
                    setRemainingMs(m * 60 * 1000);
                  }}
                >
                  {m}m
                </button>
              ))}
            </div>
          )}

          <div className="timer-clock" role="timer" aria-live="off">
            {formatDurationMs(timerMode === "stopwatch" ? elapsedMs : remainingMs)}
          </div>

          {timerMode === "pomodoro" && (
            <p className="intro" style={{ textAlign: "center", marginBottom: 16 }}>
              Completed focus sessions: {pomoSessions}
            </p>
          )}

          <div style={{ display: "flex", justifyContent: "center", gap: 10 }}>
            <button type="button" className="btn-primary" onClick={() => setTimerRunning((r) => !r)}>
              {timerRunning ? <Pause size={14} /> : <Play size={14} />}
              {timerRunning ? "Pause" : "Start"}
            </button>
            {timerMode === "stopwatch" && (
              <button type="button" className="btn-secondary" onClick={() => setLaps((prev) => [elapsedMs, ...prev])} disabled={!timerRunning && elapsedMs === 0}>
                Lap
              </button>
            )}
            <button type="button" className="btn-secondary" style={{ display: "inline-flex", alignItems: "center", gap: 6 }} onClick={resetCurrentTimer}>
              <RotateCcw size={13} /> Reset
            </button>
          </div>

          {timerMode === "stopwatch" && laps.length > 0 && (
            <div className="list" style={{ marginTop: 18 }}>
              {laps.map((lapMs, idx) => (
                <div key={`${lapMs}-${idx}`} className="item" style={{ cursor: "default" }}>
                  <span className="itemtext"><b>Lap {laps.length - idx}</b></span>
                  <span style={{ fontSize: 12, color: "#a895ff", fontVariantNumeric: "tabular-nums" }}>
                    {formatDurationMs(lapMs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── Unit Converter ─────────────────────────────────────────────── */}
      {tool === "converter" && (
        <div className="util-card" style={{ maxWidth: 640 }}>
          <div className="filter-row">
            {UNIT_CATEGORIES.map((cat) => (
              <button
                type="button"
                key={cat.id}
                className={`chip ${unitCat === cat.id ? "active" : ""}`}
                onClick={() => changeUnitCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="converter-grid">
            <div>
              <label className="muted tiny" style={{ display: "block", paddingLeft: 0, marginBottom: 6 }}>FROM</label>
              <input
                type="number"
                className="modal-input"
                value={unitValue}
                onChange={(e) => setUnitValue(e.target.value)}
                aria-label="Value to convert"
              />
              <select
                className="modal-input"
                style={{ marginTop: 8 }}
                value={fromUnit}
                onChange={(e) => setFromUnit(e.target.value)}
                aria-label="Source unit"
              >
                {activeCategory.units.map((u) => (
                  <option key={u.id} value={u.id}>{u.label}</option>
                ))}
              </select>
            </div>

            <button
              type="button"
              className="btn-secondary"
              style={{ alignSelf: "center" }}
              title="Swap units"
              aria-label="Swap units"
              onClick={() => {
                setFromUnit(toUnit);
                setToUnit(fromUnit);
              }}
            >
              <ArrowLeftRight size={15} />
            </button>

            <div>
              <label className="muted tiny" style={{ display: "block", paddingLeft: 0, marginBottom: 6 }}>TO</label>
              <div className="modal-input" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ color: "#a895ff" }}>{convertedOutput}</strong>
                <button type="button" className="icon-btn" aria-label="Copy converted value" onClick={() => notifyCopy(convertedOutput, "value")}>
                  <Copy size={13} />
                </button>
              </div>
              <select
                className="modal-input"
                style={{ marginTop: 8 }}
                value={toUnit}
                onChange={(e) => setToUnit(e.target.value)}
                aria-label="Target unit"
              >
                {activeCategory.units.map((u) => (
                  <option key={u.id} value={u.id}>{u.label}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ─── QR Generator ───────────────────────────────────────────────── */}
      {tool === "qr" && (
        <div className="util-grid">
          <div className="util-card">
            <label className="muted tiny" style={{ display: "block", paddingLeft: 0, marginBottom: 8 }}>TEXT OR URL</label>
            <textarea
              className="modal-textarea"
              style={{ minHeight: 110 }}
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              placeholder="Enter URL, Wi-Fi text, or note…"
            />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12, flexWrap: "wrap", gap: 8 }}>
              <div className="filter-row" style={{ marginBottom: 0 }}>
                {(["L", "M", "Q", "H"] as const).map((lvl) => (
                  <button type="button" key={lvl} className={`chip ${qrLevel === lvl ? "active" : ""}`} onClick={() => setQrLevel(lvl)}>
                    EC {lvl}
                  </button>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn-secondary" onClick={() => notifyCopy(qrInput, "text")}>Copy text</button>
                <button type="button" className="btn-primary" disabled={!qrState.matrix} onClick={downloadQrPng}>
                  <Download size={14} /> PNG
                </button>
              </div>
            </div>
          </div>

          <div className="util-card" style={{ display: "grid", placeItems: "center" }}>
            {qrState.error ? (
              <p style={{ color: "#ff969e", fontSize: 12 }}>{qrState.error}</p>
            ) : qrState.matrix ? (
              <div style={{ background: "#ffffff", padding: 16, borderRadius: 12 }}>
                <svg
                  width={200}
                  height={200}
                  viewBox={`0 0 ${qrState.matrix.length} ${qrState.matrix.length}`}
                  role="img"
                  aria-label="Generated QR code"
                >
                  <rect width={qrState.matrix.length} height={qrState.matrix.length} fill="#ffffff" />
                  {qrState.matrix.map((row, r) =>
                    row.map((dark, c) =>
                      dark ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0c0d12" /> : null
                    )
                  )}
                </svg>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* ─── Color Picker ───────────────────────────────────────────────── */}
      {tool === "color" && (
        <div className="util-grid">
          <div className="util-card">
            <div style={{ display: "flex", gap: 14, alignItems: "center", marginBottom: 16 }}>
              <input
                type="color"
                value={normalizedHex}
                onChange={(e) => setColorHexInput(e.target.value)}
                aria-label="Pick color"
                style={{ width: 64, height: 64, border: "none", background: "transparent", cursor: "pointer", padding: 0 }}
              />
              <div style={{ flex: 1 }}>
                <label className="muted tiny" style={{ display: "block", paddingLeft: 0, marginBottom: 6 }}>HEX VALUE</label>
                <input
                  className="modal-input"
                  value={colorHexInput}
                  onChange={(e) => setColorHexInput(e.target.value)}
                  placeholder="#a895ff"
                  aria-label="Hex color code"
                />
              </div>
            </div>

            <div className="filter-row">
              {COLOR_PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset}
                  aria-label={`Preset ${preset}`}
                  onClick={() => setColorHexInput(preset)}
                  style={{ width: 26, height: 26, borderRadius: 999, background: preset, border: normalizedHex === preset ? "2px solid #ffffff" : "1px solid #353749", cursor: "pointer" }}
                />
              ))}
            </div>
          </div>

          <div className="util-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {[
              { label: "HEX", value: normalizedHex },
              { label: "RGB", value: `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` },
              { label: "HSL", value: `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)` },
            ].map((row) => (
              <div key={row.label} className="modal-input" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span><small style={{ color: "#858695", marginRight: 10 }}>{row.label}</small>{row.value}</span>
                <button type="button" className="icon-btn" aria-label={`Copy ${row.label}`} onClick={() => notifyCopy(row.value, row.label)}>
                  <Copy size={13} />
                </button>
              </div>
            ))}

            <div style={{ display: "flex", gap: 8, marginTop: 4, flexWrap: "wrap" }}>
              <span className={`chip ${darkBgContrast >= 4.5 ? "active" : ""}`}>
                On Dark (#0c0d12): {darkBgContrast}:1 {darkBgContrast >= 4.5 ? "AA" : "Low"}
              </span>
              <span className={`chip ${lightBgContrast >= 4.5 ? "active" : ""}`}>
                On Light (#ffffff): {lightBgContrast}:1 {lightBgContrast >= 4.5 ? "AA" : "Low"}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
