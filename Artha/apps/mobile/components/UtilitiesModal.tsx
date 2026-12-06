import React, { useEffect, useMemo, useState } from "react";
import {
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { ArrowLeft, ArrowLeftRight, Pause, Play, RotateCcw } from "lucide-react-native";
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
  type UnitCategoryId,
} from "@artha/shared";

type ToolId = "calculator" | "timer" | "converter" | "qr" | "color";

const TOOLS: Array<{ id: ToolId; label: string }> = [
  { id: "calculator", label: "Calculator" },
  { id: "timer", label: "Pomodoro & Timer" },
  { id: "converter", label: "Units" },
  { id: "qr", label: "QR" },
  { id: "color", label: "Color" },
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

export function UtilitiesModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const [tool, setTool] = useState<ToolId>("calculator");

  // Calculator
  const [expr, setExpr] = useState("");
  const [calcResult, setCalcResult] = useState("0");
  const [calcError, setCalcError] = useState<string | null>(null);

  // Timers & Pomodoro
  const [timerMode, setTimerMode] = useState<"pomodoro" | "countdown" | "stopwatch">("pomodoro");
  const [pomoPhase, setPomoPhase] = useState<"focus" | "short" | "long">("focus");
  const [pomoSessions, setPomoSessions] = useState(0);
  const [customMinutes, setCustomMinutes] = useState("10");
  const [remainingMs, setRemainingMs] = useState(25 * 60 * 1000);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [timerRunning, setTimerRunning] = useState(false);

  // Unit Converter
  const [unitCat, setUnitCat] = useState<UnitCategoryId>("length");
  const [unitValue, setUnitValue] = useState("1");
  const [fromUnit, setFromUnit] = useState("km");
  const [toUnit, setToUnit] = useState("mi");

  // QR Generator
  const [qrInput, setQrInput] = useState("https://artha.app");

  // Color Picker
  const [colorHex, setColorHex] = useState("#a895ff");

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
              setPomoSessions((n) => n + 1);
            }
            return 0;
          }
          return next;
        });
      }
    }, 250);
    return () => clearInterval(id);
  }, [timerRunning, timerMode, pomoPhase]);

  const handleCalcKey = (key: string) => {
    setCalcError(null);
    if (key === "C") {
      setExpr("");
      setCalcResult("0");
      return;
    }
    if (key === "=") {
      try {
        setCalcResult(String(evaluateExpression(expr)));
      } catch (err: unknown) {
        setCalcError(err instanceof Error ? err.message : "Error");
      }
      return;
    }
    setExpr((prev) => prev + key);
  };

  const activeCat = useMemo(
    () => UNIT_CATEGORIES.find((c) => c.id === unitCat)!,
    [unitCat]
  );

  const convertedOutput = useMemo(() => {
    const num = Number(unitValue);
    if (unitValue.trim() === "" || !Number.isFinite(num)) return "—";
    try {
      return String(convertUnit(unitCat, num, fromUnit, toUnit));
    } catch {
      return "—";
    }
  }, [unitCat, unitValue, fromUnit, toUnit]);

  const qrState = useMemo(() => {
    try {
      return { matrix: generateQrMatrix(qrInput, "M"), error: null };
    } catch (err: unknown) {
      return {
        matrix: null,
        error: err instanceof Error ? err.message : "Invalid input",
      };
    }
  }, [qrInput]);

  const normalizedHex = normalizeHexColor(colorHex) ?? "#a895ff";
  const rgb = hexToRgb(normalizedHex)!;
  const hsl = rgbToHsl(rgb);
  const darkContrast = getContrastRatio(rgb, { r: 12, g: 13, b: 18 });
  const lightContrast = getContrastRatio(rgb, { r: 255, g: 255, b: 255 });

  return (
    <Modal visible={visible} animationType="slide">
      <SafeAreaView style={u.safe}>
        <View style={u.header}>
          <TouchableOpacity onPress={onClose} style={u.iconBtn}>
            <ArrowLeft size={20} color="#f4f4f5" />
          </TouchableOpacity>
          <Text style={u.headerTitle}>Utilities</Text>
          <View style={{ width: 32 }} />
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 44 }} contentContainerStyle={u.tabsScroll}>
          {TOOLS.map((t) => (
            <TouchableOpacity
              key={t.id}
              style={[u.chip, tool === t.id && u.chipActive]}
              onPress={() => setTool(t.id)}
            >
              <Text style={[u.chipText, tool === t.id && u.chipTextActive]}>{t.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView contentContainerStyle={u.body} keyboardShouldPersistTaps="handled">
          {tool === "calculator" && (
            <View style={u.card}>
              <View style={u.calcScreen}>
                <TextInput
                  style={u.calcExpr}
                  value={expr}
                  onChangeText={(val) => {
                    setExpr(val);
                    setCalcError(null);
                  }}
                  placeholder="0"
                  placeholderTextColor="#555"
                />
                <Text style={[u.calcResult, calcError && { color: "#ff969e", fontSize: 16 }]}>
                  {calcError || calcResult}
                </Text>
              </View>

              <View style={u.calcGrid}>
                {CALC_KEYS.map((key) => {
                  const isEq = key === "=";
                  const isClear = key === "C";
                  const isOp = ["÷", "×", "-", "+", "%", "(", ")"].includes(key);
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[
                        u.calcKey,
                        isOp && u.calcKeyOp,
                        isClear && u.calcKeyClear,
                        isEq && u.calcKeyEq,
                      ]}
                      onPress={() => handleCalcKey(key)}
                    >
                      <Text style={u.calcKeyText}>{key}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {tool === "timer" && (
            <View style={u.card}>
              <View style={u.rowWrap}>
                {(["pomodoro", "countdown", "stopwatch"] as const).map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[u.chip, timerMode === m && u.chipActive]}
                    onPress={() => {
                      setTimerRunning(false);
                      setTimerMode(m);
                      if (m === "pomodoro") {
                        setPomoPhase("focus");
                        setRemainingMs(25 * 60 * 1000);
                      } else if (m === "countdown") {
                        setRemainingMs((Math.max(1, Number(customMinutes) || 10)) * 60 * 1000);
                      } else {
                        setElapsedMs(0);
                      }
                    }}
                  >
                    <Text style={[u.chipText, timerMode === m && u.chipTextActive]}>
                      {m === "pomodoro" ? "Pomodoro" : m === "countdown" ? "Countdown" : "Stopwatch"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {timerMode === "pomodoro" && (
                <View style={u.rowWrap}>
                  {(
                    [
                      ["focus", "Focus 25m", 25],
                      ["short", "Short 5m", 5],
                      ["long", "Long 15m", 15],
                    ] as const
                  ).map(([p, label, mins]) => (
                    <TouchableOpacity
                      key={p}
                      style={[u.chip, pomoPhase === p && u.chipActive]}
                      onPress={() => {
                        setTimerRunning(false);
                        setPomoPhase(p);
                        setRemainingMs(mins * 60 * 1000);
                      }}
                    >
                      <Text style={[u.chipText, pomoPhase === p && u.chipTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {timerMode === "countdown" && (
                <TextInput
                  style={u.input}
                  keyboardType="numeric"
                  value={customMinutes}
                  onChangeText={(val) => {
                    setCustomMinutes(val);
                    if (!timerRunning) {
                      setRemainingMs(Math.max(1, Number(val) || 1) * 60 * 1000);
                    }
                  }}
                  placeholder="Minutes"
                  placeholderTextColor="#666"
                />
              )}

              <Text style={u.timerClock}>
                {formatDurationMs(timerMode === "stopwatch" ? elapsedMs : remainingMs)}
              </Text>
              {timerMode === "pomodoro" && (
                <Text style={u.subText}>Completed sessions: {pomoSessions}</Text>
              )}

              <View style={u.actionsRow}>
                <TouchableOpacity style={u.primaryBtn} onPress={() => setTimerRunning((r) => !r)}>
                  {timerRunning ? <Pause size={15} color="#fff" /> : <Play size={15} color="#fff" />}
                  <Text style={u.primaryBtnText}>{timerRunning ? "Pause" : "Start"}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={u.secondaryBtn}
                  onPress={() => {
                    setTimerRunning(false);
                    if (timerMode === "pomodoro") {
                      const mins = pomoPhase === "focus" ? 25 : pomoPhase === "short" ? 5 : 15;
                      setRemainingMs(mins * 60 * 1000);
                    } else if (timerMode === "countdown") {
                      setRemainingMs(Math.max(1, Number(customMinutes) || 10) * 60 * 1000);
                    } else {
                      setElapsedMs(0);
                    }
                  }}
                >
                  <RotateCcw size={14} color="#d4c7ff" />
                  <Text style={u.secondaryBtnText}>Reset</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {tool === "converter" && (
            <View style={u.card}>
              <View style={u.rowWrap}>
                {UNIT_CATEGORIES.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[u.chip, unitCat === cat.id && u.chipActive]}
                    onPress={() => {
                      setUnitCat(cat.id);
                      setFromUnit(cat.units[0].id);
                      setToUnit(cat.units[Math.min(1, cat.units.length - 1)].id);
                    }}
                  >
                    <Text style={[u.chipText, unitCat === cat.id && u.chipTextActive]}>{cat.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TextInput
                style={u.input}
                keyboardType="numeric"
                value={unitValue}
                onChangeText={setUnitValue}
                placeholder="Value"
                placeholderTextColor="#666"
              />

              <Text style={u.label}>FROM</Text>
              <View style={u.rowWrap}>
                {activeCat.units.map((unit) => (
                  <TouchableOpacity key={unit.id} style={[u.chip, fromUnit === unit.id && u.chipActive]} onPress={() => setFromUnit(unit.id)}>
                    <Text style={[u.chipText, fromUnit === unit.id && u.chipTextActive]}>{unit.id.toUpperCase()}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                style={[u.secondaryBtn, { alignSelf: "flex-start", marginVertical: 8 }]}
                onPress={() => {
                  setFromUnit(toUnit);
                  setToUnit(fromUnit);
                }}
              >
                <ArrowLeftRight size={14} color="#d4c7ff" />
                <Text style={u.secondaryBtnText}>Swap units</Text>
              </TouchableOpacity>

              <Text style={u.label}>TO</Text>
              <View style={u.rowWrap}>
                {activeCat.units.map((unit) => (
                  <TouchableOpacity key={unit.id} style={[u.chip, toUnit === unit.id && u.chipActive]} onPress={() => setToUnit(unit.id)}>
                    <Text style={[u.chipText, toUnit === unit.id && u.chipTextActive]}>{unit.id.toUpperCase()}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={u.resultBox}>
                <Text style={u.resultLabel}>Result</Text>
                <Text style={u.resultValue}>{convertedOutput}</Text>
              </View>
            </View>
          )}

          {tool === "qr" && (
            <View style={u.card}>
              <TextInput
                style={[u.input, { minHeight: 80, textAlignVertical: "top" }]}
                multiline
                value={qrInput}
                onChangeText={setQrInput}
                placeholder="Enter URL or text…"
                placeholderTextColor="#666"
              />
              {qrState.error ? (
                <Text style={{ color: "#ff969e", fontSize: 12 }}>{qrState.error}</Text>
              ) : qrState.matrix ? (
                <View style={u.qrContainer}>
                  <View style={u.qrWhiteFrame}>
                    {qrState.matrix.map((row, r) => (
                      <View key={r} style={{ flexDirection: "row" }}>
                        {row.map((dark, c) => (
                          <View
                            key={c}
                            style={{
                              width: Math.max(4, Math.floor(200 / qrState.matrix!.length)),
                              height: Math.max(4, Math.floor(200 / qrState.matrix!.length)),
                              backgroundColor: dark ? "#0c0d12" : "#ffffff",
                            }}
                          />
                        ))}
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </View>
          )}

          {tool === "color" && (
            <View style={u.card}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14 }}>
                <View style={{ width: 52, height: 52, borderRadius: 12, backgroundColor: normalizedHex, borderWidth: 1, borderColor: "#353749" }} />
                <TextInput
                  style={[u.input, { flex: 1, marginBottom: 0 }]}
                  value={colorHex}
                  onChangeText={setColorHex}
                  autoCapitalize="none"
                  placeholder="#a895ff"
                  placeholderTextColor="#666"
                />
              </View>

              <View style={u.rowWrap}>
                {COLOR_PRESETS.map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    onPress={() => setColorHex(preset)}
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: preset,
                      borderWidth: normalizedHex === preset ? 2 : 1,
                      borderColor: normalizedHex === preset ? "#fff" : "#353749",
                    }}
                  />
                ))}
              </View>

              <View style={u.resultBox}>
                <Text style={u.subText}>HEX: {normalizedHex}</Text>
                <Text style={u.subText}>RGB: rgb({rgb.r}, {rgb.g}, {rgb.b})</Text>
                <Text style={u.subText}>HSL: hsl({hsl.h}, {hsl.s}%, {hsl.l}%)</Text>
                <Text style={u.subText}>Contrast on dark (#0c0d12): {darkContrast}:1</Text>
                <Text style={u.subText}>Contrast on light (#ffffff): {lightContrast}:1</Text>
              </View>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const u = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0c0d12" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: "#252630" },
  headerTitle: { fontSize: 17, fontWeight: "700", color: "#f4f4f5" },
  iconBtn: { padding: 6 },
  tabsScroll: { paddingHorizontal: 16, alignItems: "center", gap: 8, marginTop: 8 },
  body: { padding: 16, paddingBottom: 40 },
  card: { backgroundColor: "#14151d", borderWidth: 1, borderColor: "#282934", borderRadius: 14, padding: 16, gap: 12 },
  rowWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { backgroundColor: "#171822", borderWidth: 1, borderColor: "#282934", borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipActive: { backgroundColor: "#27223d", borderColor: "#7864df" },
  chipText: { color: "#9c9db2", fontSize: 11 },
  chipTextActive: { color: "#e4dcff", fontWeight: "600" },
  input: { backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2e3042", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, color: "#f4f4f5", fontSize: 13 },
  label: { fontSize: 10, fontWeight: "700", color: "#858695", letterSpacing: 1 },
  calcScreen: { backgroundColor: "#0f1016", borderWidth: 1, borderColor: "#262734", borderRadius: 10, padding: 12 },
  calcExpr: { color: "#9c9db2", fontSize: 14, textAlign: "right" },
  calcResult: { color: "#f4f4f5", fontSize: 28, fontWeight: "700", textAlign: "right", marginTop: 6 },
  calcGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  calcKey: { width: "22.8%", paddingVertical: 14, borderRadius: 9, backgroundColor: "#1a1b26", borderWidth: 1, borderColor: "#2a2b38", alignItems: "center" },
  calcKeyOp: { backgroundColor: "#201d2d" },
  calcKeyClear: { backgroundColor: "#2b1a1e" },
  calcKeyEq: { backgroundColor: "#7864df", borderColor: "#7864df" },
  calcKeyText: { color: "#f4f4f5", fontSize: 16, fontWeight: "700" },
  timerClock: { fontSize: 48, fontWeight: "700", color: "#f4f4f5", textAlign: "center", marginVertical: 14 },
  subText: { color: "#c4c5d4", fontSize: 12, textAlign: "center" },
  actionsRow: { flexDirection: "row", justifyContent: "center", gap: 10 },
  primaryBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#7864df", paddingHorizontal: 18, paddingVertical: 11, borderRadius: 9 },
  primaryBtnText: { color: "#fff", fontSize: 13, fontWeight: "600" },
  secondaryBtn: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "#22232e", borderWidth: 1, borderColor: "#302b4b", paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9 },
  secondaryBtnText: { color: "#d4c7ff", fontSize: 12, fontWeight: "600" },
  resultBox: { backgroundColor: "#0f1016", borderWidth: 1, borderColor: "#262734", borderRadius: 10, padding: 12, gap: 6, marginTop: 6 },
  resultLabel: { fontSize: 11, color: "#858695" },
  resultValue: { fontSize: 22, fontWeight: "700", color: "#a895ff" },
  qrContainer: { alignItems: "center", paddingVertical: 12 },
  qrWhiteFrame: { backgroundColor: "#ffffff", padding: 14, borderRadius: 12 },
});
