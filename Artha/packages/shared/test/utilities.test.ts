import { test } from "node:test";
import assert from "node:assert/strict";
import {
  convertUnit,
  evaluateExpression,
  formatDurationMs,
  generateQrMatrix,
  getContrastRatio,
  hexToRgb,
  normalizeHexColor,
  rgbToHex,
  rgbToHsl,
} from "../src/index";

test("evaluateExpression handles operator precedence, parentheses, unary minus, and errors", () => {
  assert.equal(evaluateExpression("2 + 3 * 4"), 14);
  assert.equal(evaluateExpression("(2 + 3) * 4"), 20);
  assert.equal(evaluateExpression("0.1 + 0.2"), 0.3);
  assert.equal(evaluateExpression("-5 + 12 / 3"), -1);
  assert.equal(evaluateExpression("10 ÷ 2 × 3"), 15);
  assert.equal(evaluateExpression("17 % 5"), 2);

  assert.throws(() => evaluateExpression("10 / 0"), /zero/);
  assert.throws(() => evaluateExpression("(2 + 3"), /parenthesis/);
  assert.throws(() => evaluateExpression("2 + alert(1)"), /Unsupported character/);
});

test("convertUnit converts length, weight, data, time, and temperature accurately", () => {
  assert.equal(convertUnit("length", 1, "km", "m"), 1000);
  assert.equal(convertUnit("weight", 1, "kg", "g"), 1000);
  assert.equal(convertUnit("data", 2, "gb", "mb"), 2048);
  assert.equal(convertUnit("time", 2, "hr", "min"), 120);
  assert.equal(convertUnit("temperature", 0, "c", "f"), 32);
  assert.equal(convertUnit("temperature", 212, "f", "c"), 100);
  assert.equal(convertUnit("temperature", 0, "c", "k"), 273.15);
});

test("color conversion and WCAG contrast helpers normalize hex, RGB, and HSL", () => {
  assert.equal(normalizeHexColor("#ABC"), "#aabbcc");
  assert.equal(normalizeHexColor("nothex"), null);

  const rgb = hexToRgb("#7864df");
  assert.deepEqual(rgb, { r: 120, g: 100, b: 223 });
  assert.equal(rgbToHex(rgb!), "#7864df");

  const hsl = rgbToHsl(rgb!);
  assert.equal(hsl.h, 250);

  const bwContrast = getContrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 });
  assert.equal(bwContrast, 21);
});

test("generateQrMatrix generates square boolean matrix and rejects empty/oversized input", () => {
  const matrix = generateQrMatrix("https://artha.app");
  assert.ok(matrix.length >= 21);
  assert.equal(matrix.length, matrix[0].length);
  assert.throws(() => generateQrMatrix("   "), /Enter text/);
  assert.throws(() => generateQrMatrix("a".repeat(1025)), /1024/);
});

test("formatDurationMs formats MM:SS and HH:MM:SS cleanly", () => {
  assert.equal(formatDurationMs(0), "00:00");
  assert.equal(formatDurationMs(65_000), "01:05");
  assert.equal(formatDurationMs(3_661_000), "01:01:01");
});
