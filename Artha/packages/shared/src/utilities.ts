import qrcodeModule from "qrcode-generator";

// ─── 1. Safe Arithmetic Calculator ───────────────────────────────────────────

type CalcToken =
  | { kind: "num"; value: number }
  | { kind: "op"; value: "+" | "-" | "*" | "/" | "%" }
  | { kind: "paren"; value: "(" | ")" };

function tokenizeExpression(raw: string): CalcToken[] {
  const tokens: CalcToken[] = [];
  let i = 0;

  while (i < raw.length) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      let dotCount = 0;
      while (i < raw.length && /[0-9.]/.test(raw[i])) {
        if (raw[i] === ".") dotCount++;
        if (dotCount > 1) throw new Error("Invalid number format");
        numStr += raw[i];
        i++;
      }
      const value = Number(numStr);
      if (!Number.isFinite(value)) throw new Error("Invalid number");
      tokens.push({ kind: "num", value });
      continue;
    }

    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "%") {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }

    if (ch === "(" || ch === ")") {
      tokens.push({ kind: "paren", value: ch });
      i++;
      continue;
    }

    if (ch === "×") {
      tokens.push({ kind: "op", value: "*" });
      i++;
      continue;
    }
    if (ch === "÷") {
      tokens.push({ kind: "op", value: "/" });
      i++;
      continue;
    }

    throw new Error(`Unsupported character: "${ch}"`);
  }

  return tokens;
}

/**
 * Evaluate a basic arithmetic expression safely without `eval` or `Function`.
 * Supports +, -, *, /, %, unary +/-, decimals, and parentheses.
 */
export function evaluateExpression(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Enter an expression");

  const tokens = tokenizeExpression(trimmed);
  let pos = 0;

  function peek(): CalcToken | undefined {
    return tokens[pos];
  }

  function consume(): CalcToken {
    return tokens[pos++];
  }

  function parseExpression(): number {
    let left = parseTerm();
    while (true) {
      const tok = peek();
      if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
        consume();
        const right = parseTerm();
        left = tok.value === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (true) {
      const tok = peek();
      if (
        tok?.kind === "op" &&
        (tok.value === "*" || tok.value === "/" || tok.value === "%")
      ) {
        consume();
        const right = parseUnary();
        if (tok.value === "*") {
          left = left * right;
        } else if (tok.value === "/") {
          if (right === 0) throw new Error("Cannot divide by zero");
          left = left / right;
        } else {
          if (right === 0) throw new Error("Cannot modulo by zero");
          left = left % right;
        }
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): number {
    const tok = peek();
    if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
      consume();
      const val = parseUnary();
      return tok.value === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    const tok = peek();
    if (!tok) throw new Error("Unexpected end of expression");

    if (tok.kind === "num") {
      consume();
      return tok.value;
    }

    if (tok.kind === "paren" && tok.value === "(") {
      consume();
      const inner = parseExpression();
      const closing = peek();
      if (closing?.kind !== "paren" || closing.value !== ")") {
        throw new Error("Missing closing parenthesis");
      }
      consume();
      return inner;
    }

    throw new Error("Invalid expression syntax");
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error("Unexpected token in expression");
  }
  if (!Number.isFinite(result)) {
    throw new Error("Result is out of range");
  }

  return Number(result.toPrecision(12));
}

// ─── 2. Unit Converter ───────────────────────────────────────────────────────

export type UnitCategoryId = "length" | "weight" | "temperature" | "data" | "time";

export type UnitOption = {
  id: string;
  label: string;
  factor?: number; // Multiplier to category's base unit (for linear units)
};

export type UnitCategory = {
  id: UnitCategoryId;
  label: string;
  units: UnitOption[];
};

export const UNIT_CATEGORIES: UnitCategory[] = [
  {
    id: "length",
    label: "Length",
    units: [
      { id: "mm", label: "Millimeter (mm)", factor: 0.001 },
      { id: "cm", label: "Centimeter (cm)", factor: 0.01 },
      { id: "m", label: "Meter (m)", factor: 1 },
      { id: "km", label: "Kilometer (km)", factor: 1000 },
      { id: "in", label: "Inch (in)", factor: 0.0254 },
      { id: "ft", label: "Foot (ft)", factor: 0.3048 },
      { id: "yd", label: "Yard (yd)", factor: 0.9144 },
      { id: "mi", label: "Mile (mi)", factor: 1609.344 },
    ],
  },
  {
    id: "weight",
    label: "Weight",
    units: [
      { id: "mg", label: "Milligram (mg)", factor: 0.001 },
      { id: "g", label: "Gram (g)", factor: 1 },
      { id: "kg", label: "Kilogram (kg)", factor: 1000 },
      { id: "oz", label: "Ounce (oz)", factor: 28.349523125 },
      { id: "lb", label: "Pound (lb)", factor: 453.59237 },
    ],
  },
  {
    id: "temperature",
    label: "Temperature",
    units: [
      { id: "c", label: "Celsius (°C)" },
      { id: "f", label: "Fahrenheit (°F)" },
      { id: "k", label: "Kelvin (K)" },
    ],
  },
  {
    id: "data",
    label: "Data Size",
    units: [
      { id: "b", label: "Byte (B)", factor: 1 },
      { id: "kb", label: "Kilobyte (KB)", factor: 1024 },
      { id: "mb", label: "Megabyte (MB)", factor: 1024 ** 2 },
      { id: "gb", label: "Gigabyte (GB)", factor: 1024 ** 3 },
      { id: "tb", label: "Terabyte (TB)", factor: 1024 ** 4 },
    ],
  },
  {
    id: "time",
    label: "Time",
    units: [
      { id: "s", label: "Second (s)", factor: 1 },
      { id: "min", label: "Minute (min)", factor: 60 },
      { id: "hr", label: "Hour (hr)", factor: 3600 },
      { id: "day", label: "Day", factor: 86400 },
    ],
  },
];

export function convertUnit(
  categoryId: UnitCategoryId,
  value: number,
  fromUnitId: string,
  toUnitId: string
): number {
  if (!Number.isFinite(value)) throw new Error("Enter a valid number");
  if (fromUnitId === toUnitId) return value;

  if (categoryId === "temperature") {
    let celsius: number;
    if (fromUnitId === "c") celsius = value;
    else if (fromUnitId === "f") celsius = (value - 32) * (5 / 9);
    else if (fromUnitId === "k") celsius = value - 273.15;
    else throw new Error("Unknown temperature unit");

    let output: number;
    if (toUnitId === "c") output = celsius;
    else if (toUnitId === "f") output = celsius * (9 / 5) + 32;
    else if (toUnitId === "k") output = celsius + 273.15;
    else throw new Error("Unknown temperature unit");

    return Number(output.toPrecision(10));
  }

  const category = UNIT_CATEGORIES.find((c) => c.id === categoryId);
  const fromUnit = category?.units.find((u) => u.id === fromUnitId);
  const toUnit = category?.units.find((u) => u.id === toUnitId);

  if (!fromUnit?.factor || !toUnit?.factor) {
    throw new Error("Unsupported unit selection");
  }

  const baseValue = value * fromUnit.factor;
  return Number((baseValue / toUnit.factor).toPrecision(10));
}

// ─── 3. Color Picker & WCAG Contrast ─────────────────────────────────────────

export type RgbColor = { r: number; g: number; b: number };
export type HslColor = { h: number; s: number; l: number };

export function normalizeHexColor(raw: string): string | null {
  const cleaned = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split("")
      .map((c) => c + c)
      .join("");
    return `#${expanded.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const norm = normalizeHexColor(hex);
  if (!norm) return null;
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function rgbToHsl({ r, g, b }: RgbColor): HslColor {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }

  return {
    h: Math.round(h * 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function relativeLuminance({ r, g, b }: RgbColor): number {
  const channel = (v: number) => {
    const srgb = v / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Calculate WCAG 2.1 contrast ratio (1..21) between two RGB colors. */
export function getContrastRatio(a: RgbColor, b: RgbColor): number {
  const lumA = relativeLuminance(a);
  const lumB = relativeLuminance(b);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

// ─── 4. QR Code Matrix Generator ─────────────────────────────────────────────

export type QrErrorLevel = "L" | "M" | "Q" | "H";

/**
 * Generate a 2D boolean QR matrix (`true` = dark module) usable on both
 * Web SVG/Canvas and React Native `<View>` grids without native SVG deps.
 */
export function generateQrMatrix(
  text: string,
  errorLevel: QrErrorLevel = "M"
): boolean[][] {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Enter text or a URL to generate a QR code");
  }
  if (trimmed.length > 1024) {
    throw new Error("QR input must be 1024 characters or fewer");
  }

  const factory =
    (qrcodeModule as unknown as { default?: typeof qrcodeModule }).default ??
    qrcodeModule;
  const qr = factory(0, errorLevel);
  qr.addData(trimmed);
  qr.make();

  const size = qr.getModuleCount();
  const matrix: boolean[][] = [];
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      row.push(qr.isDark(r, c));
    }
    matrix.push(row);
  }
  return matrix;
}

// ─── 5. Timer Formatting ─────────────────────────────────────────────────────

/** Format milliseconds as `MM:SS` or `HH:MM:SS` cleanly. */
export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}
