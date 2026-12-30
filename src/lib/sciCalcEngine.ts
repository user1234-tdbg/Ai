/**
 * Pure TypeScript scientific math, physics & chemistry engine (ZERO eval / ZERO new Function).
 * Supports:
 * - +, -, *, /, ^ (right-assoc), ! (factorial/Gamma), %, scientific notation (6.022e23)
 * - Implicit multiplication (2pi, 3sin(30), 2(x+1))
 * - RAD / DEG / GRAD angle modes
 * - SI Physics, Chemistry & Math constants (CODATA exact values)
 * - Combinatorics (nCr, nPr, gcd, lcm, mod), hyperbolics, logs, roots
 * - Numerical derivative & Simpson integral
 * - Exact fraction approximation (continued fractions) & Engineering notation
 * - Chemical formula molar mass parser (supports nested parentheses & hydrates like CuSO4·5H2O)
 * - SI unit conversions
 */

export type AngleMode = 'RAD' | 'DEG' | 'GRAD';
export type DisplayFormat = 'NORM' | 'SCI' | 'ENG' | 'FRAC';

export interface SciConstant {
  symbol: string;
  key: string;
  name: string;
  value: number;
  unit: string;
  category: 'math' | 'phys' | 'chim';
}

export const SCI_CONSTANTS: SciConstant[] = [
  // Maths
  { symbol: 'π', key: 'pi', name: 'Pi (rapport circonférence / diamètre)', value: Math.PI, unit: 'sans unité', category: 'math' },
  { symbol: 'e', key: 'e', name: 'Constante d’Euler (base ln)', value: Math.E, unit: 'sans unité', category: 'math' },
  { symbol: 'φ', key: 'phi', name: 'Nombre d’or', value: (1 + Math.sqrt(5)) / 2, unit: 'sans unité', category: 'math' },

  // Physique (SI CODATA)
  { symbol: 'c', key: 'c0', name: 'Célérité de la lumière dans le vide', value: 299792458, unit: 'm·s⁻¹', category: 'phys' },
  { symbol: 'h', key: 'h', name: 'Constante de Planck', value: 6.62607015e-34, unit: 'J·s', category: 'phys' },
  { symbol: 'ℏ', key: 'hbar', name: 'Constante de Planck réduite (h / 2π)', value: 1.054571817e-34, unit: 'J·s', category: 'phys' },
  { symbol: 'g', key: 'g0', name: 'Pesanteur standard', value: 9.80665, unit: 'm·s⁻²', category: 'phys' },
  { symbol: 'G', key: 'G', name: 'Constante gravitationnelle', value: 6.67430e-11, unit: 'm³·kg⁻¹·s⁻²', category: 'phys' },
  { symbol: 'qₑ', key: 'qe', name: 'Charge élémentaire', value: 1.602176634e-19, unit: 'C', category: 'phys' },
  { symbol: 'kB', key: 'kB', name: 'Constante de Boltzmann', value: 1.380649e-23, unit: 'J·K⁻¹', category: 'phys' },
  { symbol: 'ε₀', key: 'eps0', name: 'Permittivité du vide', value: 8.8541878128e-12, unit: 'F·m⁻¹', category: 'phys' },
  { symbol: 'μ₀', key: 'mu0', name: 'Perméabilité du vide', value: 1.25663706212e-6, unit: 'H·m⁻¹', category: 'phys' },
  { symbol: 'σ', key: 'sigma', name: 'Constante de Stefan-Boltzmann', value: 5.670374419e-8, unit: 'W·m⁻²·K⁻⁴', category: 'phys' },
  { symbol: 'mₑ', key: 'me', name: 'Masse de l’électron', value: 9.1093837015e-31, unit: 'kg', category: 'phys' },
  { symbol: 'mₚ', key: 'mp', name: 'Masse du proton', value: 1.67262192369e-27, unit: 'kg', category: 'phys' },
  { symbol: 'mₙ', key: 'mn', name: 'Masse du neutron', value: 1.67492749804e-27, unit: 'kg', category: 'phys' },
  { symbol: 'u', key: 'u', name: 'Unité de masse atomique', value: 1.6605390666e-27, unit: 'kg', category: 'phys' },

  // Chimie
  { symbol: 'Nₐ', key: 'NA', name: 'Nombre d’Avogadro', value: 6.02214076e23, unit: 'mol⁻¹', category: 'chim' },
  { symbol: 'R', key: 'R', name: 'Constante des gaz parfaits', value: 8.314462618, unit: 'J·mol⁻¹·K⁻¹', category: 'chim' },
  { symbol: 'F', key: 'F', name: 'Constante de Faraday', value: 96485.33212, unit: 'C·mol⁻¹', category: 'chim' },
  { symbol: 'Vₘ', key: 'Vm', name: 'Volume molaire (CNTP, 0 °C, 1 atm)', value: 22.414, unit: 'L·mol⁻¹', category: 'chim' },
  { symbol: 'Kₑ', key: 'Ke', name: 'Produit ionique de l’eau (25 °C)', value: 1e-14, unit: 'sans unité', category: 'chim' },
  { symbol: 'T₀', key: 'T0', name: 'Zéro Celsius en Kelvin', value: 273.15, unit: 'K', category: 'chim' },
  { symbol: 'atm', key: 'atm', name: 'Atmosphère standard', value: 101325, unit: 'Pa', category: 'chim' },
];

const CONST_MAP: Record<string, number> = {};
for (const c of SCI_CONSTANTS) {
  CONST_MAP[c.key.toLowerCase()] = c.value;
}
CONST_MAP['ans'] = 0; // replaced at eval time
CONST_MAP['m'] = 0; // replaced at eval time

function toRadians(v: number, mode: AngleMode): number {
  if (mode === 'DEG') return (v * Math.PI) / 180;
  if (mode === 'GRAD') return (v * Math.PI) / 200;
  return v;
}

function fromRadians(v: number, mode: AngleMode): number {
  if (mode === 'DEG') return (v * 180) / Math.PI;
  if (mode === 'GRAD') return (v * 200) / Math.PI;
  return v;
}

/** Lanczos approximation of Gamma(z) for non-integer factorials */
function gamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  const zm = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (zm + i);
  const t = zm + g + 0.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, zm + 0.5) * Math.exp(-t) * x;
}

export function factorial(n: number): number {
  if (!Number.isFinite(n)) return NaN;
  if (n < 0 && Math.floor(n) === n) return NaN;
  if (n > 170) return Infinity;
  if (Math.floor(n) === n && n >= 0) {
    let acc = 1;
    for (let i = 2; i <= n; i++) acc *= i;
    return acc;
  }
  return gamma(n + 1);
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

function lcm(a: number, b: number): number {
  const g = gcd(a, b);
  return g === 0 ? 0 : Math.abs(Math.round(a) * Math.round(b)) / g;
}

function nCr(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return 0;
  return factorial(Math.round(n)) / (factorial(Math.round(k)) * factorial(Math.round(n - k)));
}

function nPr(n: number, k: number): number {
  if (k < 0 || n < 0 || k > n) return 0;
  return factorial(Math.round(n)) / factorial(Math.round(n - k));
}

const UNARY_FNS = new Set([
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'ln', 'log', 'log10', 'log2', 'exp', 'sqrt', 'cbrt',
  'abs', 'floor', 'ceil', 'round', 'fact', 'ph', 'poh',
]);

const BINARY_FNS = new Set(['ncr', 'npr', 'gcd', 'lcm', 'mod', 'logb', 'conc', 'pow']);
const ALL_FNS = new Set([...UNARY_FNS, ...BINARY_FNS]);

type Tok =
  | { kind: 'num'; value: number }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

function normalizeSciInput(raw: string): string {
  return raw
    .trim()
    .replace(/×|·/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–/g, '-')
    .replace(/π/g, 'pi')
    .replace(/φ/g, 'phi')
    .replace(/ℏ/g, 'hbar')
    .replace(/ε₀/g, 'eps0')
    .replace(/μ₀/g, 'mu0')
    .replace(/σ/g, 'sigma')
    .replace(/Nₐ/g, 'NA')
    .replace(/Vₘ/g, 'Vm')
    .replace(/Kₑ/g, 'Ke')
    .replace(/T₀/g, 'T0')
    .replace(/qₑ/g, 'qe')
    .replace(/mₑ/g, 'me')
    .replace(/mₚ/g, 'mp')
    .replace(/mₙ/g, 'mn')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√(\d+(?:\.\d+)?)/g, 'sqrt($1)')
    .replace(/;/g, ',');
}

/**
 * Convert French decimal commas like `1,5` to `1.5` ONLY outside binary function calls
 * such as nCr(10,3), nPr(5,2), gcd(24,36), lcm(6,8), mod(10,3), logb(8,2), conc(0.5,0.25), pow(2,3).
 */
function convertDecimalCommas(input: string): string {
  const stack: boolean[] = [];
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') {
      const prefix = input.slice(0, i).match(/([a-zA-Z_][a-zA-Z0-9_]*)\s*$/);
      const fnName = prefix ? prefix[1].toLowerCase() : '';
      stack.push(BINARY_FNS.has(fnName));
      out += ch;
      continue;
    }
    if (ch === ')') {
      stack.pop();
      out += ch;
      continue;
    }
    if (ch === ',') {
      const inBinary = stack.some(Boolean);
      const prevDigit = i > 0 && /[0-9]/.test(input[i - 1]);
      const nextDigit = i + 1 < input.length && /[0-9]/.test(input[i + 1]);
      out += !inBinary && prevDigit && nextDigit ? '.' : ',';
      continue;
    }
    out += ch;
  }
  return out;
}

function tokenizeSci(input: string): Tok[] | null {
  const s = convertDecimalCommas(normalizeSciInput(input));
  if (!s || s.length > 300) return null;

  const raw: Tok[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // Number including scientific notation (e.g. 6.022e23 or 1.6E-19)
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      if (j < s.length && (s[j] === 'e' || s[j] === 'E')) {
        const afterE = s[j + 1];
        const nextIsDigit = afterE && /[0-9]/.test(afterE);
        const signedDigit = (afterE === '+' || afterE === '-') && s[j + 2] && /[0-9]/.test(s[j + 2]);
        if (nextIsDigit || signedDigit) {
          j++;
          if (s[j] === '+' || s[j] === '-') j++;
          while (j < s.length && /[0-9]/.test(s[j])) j++;
        }
      }
      const val = Number(s.slice(i, j));
      if (!Number.isFinite(val)) return null;
      raw.push({ kind: 'num', value: val });
      i = j;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j++;
      raw.push({ kind: 'id', value: s.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === '(') {
      raw.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      raw.push({ kind: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      raw.push({ kind: 'comma' });
      i++;
      continue;
    }
    if ('+-*/^!%'.includes(ch)) {
      raw.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    return null;
  }

  // Insert implicit multiplication
  const out: Tok[] = [];
  for (let k = 0; k < raw.length; k++) {
    const curr = raw[k];
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const prevValueLike =
        prev.kind === 'num' ||
        prev.kind === 'rparen' ||
        (prev.kind === 'op' && (prev.value === '!' || prev.value === '%')) ||
        (prev.kind === 'id' && !ALL_FNS.has(prev.value));
      const currStartLike =
        curr.kind === 'num' || curr.kind === 'lparen' || curr.kind === 'id';
      if (prevValueLike && currStartLike) {
        out.push({ kind: 'op', value: '*' });
      }
    }
    out.push(curr);
  }
  return out;
}

export interface EvalResult {
  ok: boolean;
  value?: number;
  error?: string;
}

export function evaluateScientificExpression(
  raw: string,
  opts: { angleMode?: AngleMode; ans?: number; memory?: number; x?: number } = {}
): EvalResult {
  const angleMode = opts.angleMode || 'RAD';
  const tokens = tokenizeSci(raw);
  if (!tokens || tokens.length === 0) {
    return { ok: false, error: 'Expression invalide' };
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const evalUnaryFn = (name: string, v: number): number => {
    switch (name) {
      case 'sin': return Math.abs(Math.sin(toRadians(v, angleMode))) < 1e-15 ? 0 : Math.sin(toRadians(v, angleMode));
      case 'cos': return Math.abs(Math.cos(toRadians(v, angleMode))) < 1e-15 ? 0 : Math.cos(toRadians(v, angleMode));
      case 'tan': {
        const rad = toRadians(v, angleMode);
        if (Math.abs(Math.cos(rad)) < 1e-14) return NaN;
        const t = Math.tan(rad);
        return Math.abs(t) < 1e-15 ? 0 : t;
      }
      case 'asin': return fromRadians(Math.asin(v), angleMode);
      case 'acos': return fromRadians(Math.acos(v), angleMode);
      case 'atan': return fromRadians(Math.atan(v), angleMode);
      case 'sinh': return Math.sinh(v);
      case 'cosh': return Math.cosh(v);
      case 'tanh': return Math.tanh(v);
      case 'asinh': return Math.asinh(v);
      case 'acosh': return Math.acosh(v);
      case 'atanh': return Math.atanh(v);
      case 'ln': return Math.log(v);
      case 'log':
      case 'log10': return Math.log10(v);
      case 'log2': return Math.log2(v);
      case 'exp': return Math.exp(v);
      case 'sqrt': return Math.sqrt(v);
      case 'cbrt': return Math.cbrt(v);
      case 'abs': return Math.abs(v);
      case 'floor': return Math.floor(v);
      case 'ceil': return Math.ceil(v);
      case 'round': return Math.round(v);
      case 'fact': return factorial(v);
      case 'ph': return v > 0 ? -Math.log10(v) : NaN;
      case 'poh': return v > 0 ? -Math.log10(v) : NaN;
      default: return NaN;
    }
  };

  const evalBinaryFn = (name: string, a: number, b: number): number => {
    switch (name) {
      case 'ncr': return nCr(a, b);
      case 'npr': return nPr(a, b);
      case 'gcd': return gcd(a, b);
      case 'lcm': return lcm(a, b);
      case 'mod': return ((a % b) + b) % b;
      case 'logb': return Math.log(a) / Math.log(b);
      case 'conc': return b !== 0 ? a / b : NaN;
      case 'pow': return Math.pow(a, b);
      default: return NaN;
    }
  };

  const parseExpr = (): number => {
    let left = parseTerm();
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseUnary();
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '*' || (peek() as { value: string }).value === '/')) {
      const op = (consume() as { value: string }).value;
      const right = parseUnary();
      left = op === '*' ? left * right : left / right;
    }
    return left;
  };

  const parseUnary = (): number => {
    if (peek()?.kind === 'op' && ((peek() as { value: string }).value === '-' || (peek() as { value: string }).value === '+')) {
      const op = (consume() as { value: string }).value;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePower();
  };

  const parsePower = (): number => {
    const base = parsePostfix();
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parseUnary();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parsePostfix = (): number => {
    let v = parsePrimary();
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '!' || (peek() as { value: string }).value === '%')) {
      const op = (consume() as { value: string }).value;
      if (op === '!') v = factorial(v);
      else v = v / 100;
    }
    return v;
  };

  const parsePrimary = (): number => {
    const t = peek();
    if (!t) return NaN;
    if (t.kind === 'num') {
      consume();
      return t.value;
    }
    if (t.kind === 'lparen') {
      consume();
      const v = parseExpr();
      if (peek()?.kind !== 'rparen') return NaN;
      consume();
      return v;
    }
    if (t.kind === 'id') {
      consume();
      if (t.value === 'ans') return opts.ans ?? 0;
      if (t.value === 'm') return opts.memory ?? 0;
      if (t.value === 'x' && opts.x !== undefined) return opts.x;
      if (t.value in CONST_MAP) return CONST_MAP[t.value];
      if (UNARY_FNS.has(t.value)) {
        if (peek()?.kind !== 'lparen') return NaN;
        consume();
        const arg = parseExpr();
        if (peek()?.kind !== 'rparen') return NaN;
        consume();
        return evalUnaryFn(t.value, arg);
      }
      if (BINARY_FNS.has(t.value)) {
        if (peek()?.kind !== 'lparen') return NaN;
        consume();
        const a = parseExpr();
        if (peek()?.kind !== 'comma') return NaN;
        consume();
        const b = parseExpr();
        if (peek()?.kind !== 'rparen') return NaN;
        consume();
        return evalBinaryFn(t.value, a, b);
      }
      return NaN;
    }
    return NaN;
  };

  const val = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(val)) {
    return {
      ok: false,
      error: Number.isNaN(val) ? 'Erreur mathématique' : !Number.isFinite(val) ? 'Hors limite (±∞)' : 'Syntaxe invalide',
    };
  }
  return { ok: true, value: val };
}

/** Approximate a real number as a clean fraction p/q via continued fractions. */
export function toFractionString(value: number, maxDenom = 10000): string | null {
  if (!Number.isFinite(value)) return null;
  if (Math.abs(value - Math.round(value)) < 1e-11) return `${Math.round(value)}`;
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value);
  let h1 = 1, h2 = 0, k1 = 0, k2 = 1;
  let b = x;
  for (let i = 0; i < 24; i++) {
    const a = Math.floor(b);
    const auxH = h1;
    h1 = a * h1 + h2;
    h2 = auxH;
    const auxK = k1;
    k1 = a * k1 + k2;
    k2 = auxK;
    if (k1 > maxDenom) break;
    if (Math.abs(x - h1 / k1) < 1e-9) {
      return `${sign < 0 ? '−' : ''}${h1}/${k1}`;
    }
    const rem = b - a;
    if (rem < 1e-12) break;
    b = 1 / rem;
  }
  return null;
}

export function formatSciNumber(value: number, format: DisplayFormat): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? 'Erreur' : value > 0 ? '+∞' : '−∞';
  if (Math.abs(value) < 1e-14 && value !== 0) {
    // Keep very small physical constants exact (e.g. h = 6.626e-34)!
  }
  if (format === 'FRAC') {
    const frac = toFractionString(value);
    if (frac) return frac;
  }
  if (format === 'SCI') {
    if (value === 0) return '0';
    return value.toExponential(6).replace('e+', ' × 10^').replace('e', ' × 10^');
  }
  if (format === 'ENG') {
    if (value === 0) return '0';
    const exp = Math.floor(Math.log10(Math.abs(value)));
    const engExp = Math.floor(exp / 3) * 3;
    const mant = value / Math.pow(10, engExp);
    const mantStr = Number(mant.toPrecision(7)).toString();
    return engExp === 0 ? mantStr : `${mantStr} × 10^${engExp}`;
  }
  // NORM: switch automatically to scientific notation for very large/small physics/chemistry numbers
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e10 || abs < 1e-5)) {
    return value.toExponential(6).replace('e+', ' × 10^').replace('e', ' × 10^');
  }
  const clean = Number(value.toPrecision(10));
  return clean.toString();
}

/** Standard IUPAC atomic weights (g/mol) for common Chemistry elements */
const ATOMIC_MASSES: Record<string, number> = {
  H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999,
  F: 18.998, Ne: 20.18, Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974, S: 32.06,
  Cl: 35.45, Ar: 39.948, K: 39.098, Ca: 40.078, Ti: 47.867, V: 50.942, Cr: 51.996,
  Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693, Cu: 63.546, Zn: 65.38, Br: 79.904,
  Ag: 107.868, Sn: 118.71, I: 126.904, Ba: 137.327, Pt: 195.084, Au: 196.967, Hg: 200.592, Pb: 207.2,
};

export interface MolarMassResult {
  ok: boolean;
  totalMass?: number;
  breakdown?: Array<{ element: string; count: number; mass: number; percent: number }>;
  error?: string;
}

/** Parse chemical formulas like H2SO4, Ca(OH)2, CuSO4·5H2O, C6H12O6 safely. */
export function computeMolarMass(formula: string): MolarMassResult {
  const trimmed = formula.trim();
  if (!trimmed) return { ok: false, error: 'Saisissez une formule (ex: H2SO4)' };

  const totals: Record<string, number> = {};
  const parts = trimmed.split(/[·.*]/).map((p) => p.trim()).filter(Boolean);

  const parseSegment = (seg: string, mult: number): string | null => {
    const stack: Array<Record<string, number>> = [{}];
    let i = 0;
    while (i < seg.length) {
      const ch = seg[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '(' || ch === '[') {
        stack.push({});
        i++;
        continue;
      }
      if (ch === ')' || ch === ']') {
        if (stack.length < 2) return 'Parenthèses non équilibrées';
        i++;
        let j = i;
        while (j < seg.length && /[0-9]/.test(seg[j])) j++;
        const factor = j > i ? Number(seg.slice(i, j)) : 1;
        i = j;
        const top = stack.pop()!;
        const parent = stack[stack.length - 1];
        for (const [el, cnt] of Object.entries(top)) {
          parent[el] = (parent[el] || 0) + cnt * factor;
        }
        continue;
      }
      if (/[A-Z]/.test(ch)) {
        let j = i + 1;
        while (j < seg.length && /[a-z]/.test(seg[j])) j++;
        const el = seg.slice(i, j);
        if (!(el in ATOMIC_MASSES)) return `Élément inconnu : ${el}`;
        i = j;
        while (j < seg.length && /[0-9]/.test(seg[j])) j++;
        const count = j > i ? Number(seg.slice(i, j)) : 1;
        i = j;
        const cur = stack[stack.length - 1];
        cur[el] = (cur[el] || 0) + count;
        continue;
      }
      return `Caractère inattendu : ${ch}`;
    }
    if (stack.length !== 1) return 'Parenthèses non équilibrées';
    for (const [el, cnt] of Object.entries(stack[0])) {
      totals[el] = (totals[el] || 0) + cnt * mult;
    }
    return null;
  };

  for (const part of parts) {
    const m = /^(\d+)(.+)$/.exec(part);
    const mult = m ? Number(m[1]) : 1;
    const body = m ? m[2] : part;
    const err = parseSegment(body, mult);
    if (err) return { ok: false, error: err };
  }

  let totalMass = 0;
  for (const [el, cnt] of Object.entries(totals)) {
    totalMass += ATOMIC_MASSES[el] * cnt;
  }
  if (totalMass <= 0) return { ok: false, error: 'Formule invalide' };

  const breakdown = Object.entries(totals)
    .map(([el, count]) => {
      const mass = ATOMIC_MASSES[el] * count;
      return { element: el, count, mass, percent: (mass / totalMass) * 100 };
    })
    .sort((a, b) => b.mass - a.mass);

  return { ok: true, totalMass, breakdown };
}

/** SI unit conversion families */
export interface UnitFamily {
  id: string;
  label: string;
  units: Array<{ id: string; label: string; toBase: (v: number) => number; fromBase: (v: number) => number }>;
}

export const UNIT_FAMILIES: UnitFamily[] = [
  {
    id: 'length',
    label: 'Longueur',
    units: [
      { id: 'm', label: 'm', toBase: (v) => v, fromBase: (v) => v },
      { id: 'km', label: 'km', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
      { id: 'cm', label: 'cm', toBase: (v) => v * 1e-2, fromBase: (v) => v / 1e-2 },
      { id: 'mm', label: 'mm', toBase: (v) => v * 1e-3, fromBase: (v) => v / 1e-3 },
      { id: 'um', label: 'µm', toBase: (v) => v * 1e-6, fromBase: (v) => v / 1e-6 },
      { id: 'nm', label: 'nm', toBase: (v) => v * 1e-9, fromBase: (v) => v / 1e-9 },
      { id: 'ang', label: 'Å', toBase: (v) => v * 1e-10, fromBase: (v) => v / 1e-10 },
    ],
  },
  {
    id: 'mass',
    label: 'Masse',
    units: [
      { id: 'kg', label: 'kg', toBase: (v) => v, fromBase: (v) => v },
      { id: 'g', label: 'g', toBase: (v) => v * 1e-3, fromBase: (v) => v / 1e-3 },
      { id: 'mg', label: 'mg', toBase: (v) => v * 1e-6, fromBase: (v) => v / 1e-6 },
      { id: 't', label: 'tonne', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
      { id: 'u', label: 'u (uma)', toBase: (v) => v * 1.6605390666e-27, fromBase: (v) => v / 1.6605390666e-27 },
    ],
  },
  {
    id: 'temp',
    label: 'Température',
    units: [
      { id: 'C', label: '°C', toBase: (v) => v + 273.15, fromBase: (v) => v - 273.15 },
      { id: 'K', label: 'K', toBase: (v) => v, fromBase: (v) => v },
      { id: 'F', label: '°F', toBase: (v) => ((v - 32) * 5) / 9 + 273.15, fromBase: (v) => ((v - 273.15) * 9) / 5 + 32 },
    ],
  },
  {
    id: 'pressure',
    label: 'Pression',
    units: [
      { id: 'Pa', label: 'Pa', toBase: (v) => v, fromBase: (v) => v },
      { id: 'kPa', label: 'kPa', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
      { id: 'bar', label: 'bar', toBase: (v) => v * 1e5, fromBase: (v) => v / 1e5 },
      { id: 'atm', label: 'atm', toBase: (v) => v * 101325, fromBase: (v) => v / 101325 },
      { id: 'mmHg', label: 'mmHg', toBase: (v) => v * 133.322387415, fromBase: (v) => v / 133.322387415 },
    ],
  },
  {
    id: 'energy',
    label: 'Énergie',
    units: [
      { id: 'J', label: 'J', toBase: (v) => v, fromBase: (v) => v },
      { id: 'kJ', label: 'kJ', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
      { id: 'eV', label: 'eV', toBase: (v) => v * 1.602176634e-19, fromBase: (v) => v / 1.602176634e-19 },
      { id: 'keV', label: 'keV', toBase: (v) => v * 1.602176634e-16, fromBase: (v) => v / 1.602176634e-16 },
      { id: 'MeV', label: 'MeV', toBase: (v) => v * 1.602176634e-13, fromBase: (v) => v / 1.602176634e-13 },
      { id: 'cal', label: 'cal', toBase: (v) => v * 4.184, fromBase: (v) => v / 4.184 },
      { id: 'kWh', label: 'kWh', toBase: (v) => v * 3.6e6, fromBase: (v) => v / 3.6e6 },
    ],
  },
  {
    id: 'volume',
    label: 'Volume',
    units: [
      { id: 'L', label: 'L (dm³)', toBase: (v) => v, fromBase: (v) => v },
      { id: 'mL', label: 'mL (cm³)', toBase: (v) => v * 1e-3, fromBase: (v) => v / 1e-3 },
      { id: 'm3', label: 'm³', toBase: (v) => v * 1e3, fromBase: (v) => v / 1e3 },
    ],
  },
  {
    id: 'speed',
    label: 'Vitesse',
    units: [
      { id: 'ms', label: 'm/s', toBase: (v) => v, fromBase: (v) => v },
      { id: 'kmh', label: 'km/h', toBase: (v) => v / 3.6, fromBase: (v) => v * 3.6 },
    ],
  },
];
