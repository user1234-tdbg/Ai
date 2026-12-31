import React, { useMemo, useRef, useState } from 'react';
import { Calculator, Download, LineChart, Plus, RotateCcw, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { ScientificCalculator } from './ScientificCalculator.tsx';

/**
 * Safe recursive-descent mathematical expression evaluator (ZERO eval / ZERO new Function).
 * Supports +, -, *, /, ^, implicit multiplication (2x, x(x+1)), unary minus,
 * constants (pi, e), variable (x), and standard math functions.
 */
type Fn = (x: number) => number;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  ln: Math.log,
  log: (v: number) => Math.log10(v),
  log10: (v: number) => Math.log10(v),
  exp: Math.exp,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
};

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' };

function normalizeMathInput(raw: string): string {
  return raw
    .trim()
    .replace(/^[a-zA-Z]\s*\(\s*x\s*\)\s*=\s*/i, '')
    .replace(/^y\s*=\s*/i, '')
    .replace(/×|·/g, '*')
    .replace(/÷/g, '/')
    .replace(/−|–/g, '-')
    .replace(/π/g, 'pi')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/,/g, '.')
    .replace(/\\left|\\right/g, '')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/\\pi/g, 'pi')
    .replace(/\\(sin|cos|tan|ln|log|exp|sqrt|abs)/g, '$1')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '(($1)/($2))');
}

function tokenize(expr: string): Token[] | null {
  const cleaned = normalizeMathInput(expr);
  if (!cleaned || cleaned.length > 200) return null;
  const rawTokens: Token[] = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < cleaned.length && /[0-9.]/.test(cleaned[j])) j++;
      const num = Number(cleaned.slice(i, j));
      if (!Number.isFinite(num)) return null;
      rawTokens.push({ kind: 'num', value: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < cleaned.length && /[a-zA-Z0-9]/.test(cleaned[j])) j++;
      rawTokens.push({ kind: 'id', value: cleaned.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[') {
      rawTokens.push({ kind: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')' || ch === '}' || ch === ']') {
      rawTokens.push({ kind: 'rparen' });
      i++;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      rawTokens.push({ kind: 'op', value: ch });
      i++;
      continue;
    }
    return null;
  }

  // Insert implicit multiplication (e.g. 2x -> 2*x, x(x+1) -> x*(x+1), )x -> )*x)
  const tokens: Token[] = [];
  for (let k = 0; k < rawTokens.length; k++) {
    const curr = rawTokens[k];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevValueLike =
        prev.kind === 'num' ||
        prev.kind === 'rparen' ||
        (prev.kind === 'id' && !(prev.value in FUNCTIONS));
      const currStartLike =
        curr.kind === 'num' || curr.kind === 'lparen' || curr.kind === 'id';
      if (prevValueLike && currStartLike) {
        tokens.push({ kind: 'op', value: '*' });
      }
    }
    tokens.push(curr);
  }
  return tokens;
}

export function compileMathExpression(raw: string): Fn | null {
  const tokens = tokenize(raw);
  if (!tokens || tokens.length === 0) return null;

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): Fn | null => {
    let left: Fn | null = parseTerm();
    if (!left) return null;
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '+' || (peek() as { value: string }).value === '-')) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      if (!right) return null;
      const l: Fn = left;
      const r: Fn = right;
      left = op === '+' ? (x: number) => l(x) + r(x) : (x: number) => l(x) - r(x);
    }
    return left;
  };

  const parseTerm = (): Fn | null => {
    let left: Fn | null = parseUnary();
    if (!left) return null;
    while (peek()?.kind === 'op' && ((peek() as { value: string }).value === '*' || (peek() as { value: string }).value === '/')) {
      const op = (consume() as { value: string }).value;
      const right = parseUnary();
      if (!right) return null;
      const l: Fn = left;
      const r: Fn = right;
      left = op === '*' ? (x: number) => l(x) * r(x) : (x: number) => l(x) / r(x);
    }
    return left;
  };

  const parseUnary = (): Fn | null => {
    if (peek()?.kind === 'op' && ((peek() as { value: string }).value === '-' || (peek() as { value: string }).value === '+')) {
      const op = (consume() as { value: string }).value;
      const inner = parseUnary();
      if (!inner) return null;
      return op === '-' ? (x) => -inner(x) : inner;
    }
    return parsePower();
  };

  const parsePower = (): Fn | null => {
    const base = parsePrimary();
    if (!base) return null;
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exp = parseUnary();
      if (!exp) return null;
      return (x) => Math.pow(base(x), exp(x));
    }
    return base;
  };

  const parsePrimary = (): Fn | null => {
    const t = peek();
    if (!t) return null;
    if (t.kind === 'num') {
      consume();
      const v = t.value;
      return () => v;
    }
    if (t.kind === 'lparen') {
      consume();
      const inner = parseExpr();
      if (!inner || peek()?.kind !== 'rparen') return null;
      consume();
      return inner;
    }
    if (t.kind === 'id') {
      consume();
      if (t.value === 'x') return (x) => x;
      if (t.value in CONSTANTS) {
        const c = CONSTANTS[t.value];
        return () => c;
      }
      if (t.value in FUNCTIONS) {
        const fn = FUNCTIONS[t.value];
        if (peek()?.kind !== 'lparen') return null;
        consume();
        const arg = parseExpr();
        if (!arg || peek()?.kind !== 'rparen') return null;
        consume();
        return (x) => fn(arg(x));
      }
      return null;
    }
    return null;
  };

  const compiled = parseExpr();
  if (!compiled || pos !== tokens.length) return null;
  return compiled;
}

const CURVE_COLORS = ['#2563EB', '#10A37F', '#EA580C', '#7C3AED'];

export interface FunctionPlotterProps {
  initialExpressions?: string[];
  initialTab?: 'plot' | 'calc';
  compact?: boolean;
  onClose?: () => void;
}

function niceStep(range: number): number {
  const rough = range / 8;
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1e-6))));
  const norm = rough / pow;
  if (norm <= 1.5) return pow;
  if (norm <= 3) return 2 * pow;
  if (norm <= 7) return 5 * pow;
  return 10 * pow;
}

export function FunctionPlotter({
  initialExpressions = ['x^2 - 2*x - 3'],
  initialTab = 'plot',
  compact = false,
  onClose,
}: FunctionPlotterProps) {
  const [expressions, setExpressions] = useState<string[]>(() =>
    initialExpressions.length > 0 ? initialExpressions.slice(0, 4) : ['x^2 - 2*x - 3']
  );
  const [activeTab, setActiveTab] = useState<'plot' | 'calc'>(initialTab);
  const [xRange, setXRange] = useState(10); // [-xRange, xRange]
  const [hoverX, setHoverX] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const W = 640;
  const H = compact ? 300 : 380;
  const PAD = 38;

  const compiled = useMemo(
    () =>
      expressions.map((expr, idx) => ({
        expr,
        fn: compileMathExpression(expr),
        color: CURVE_COLORS[idx % CURVE_COLORS.length],
        label: idx === 0 ? 'f' : idx === 1 ? 'g' : idx === 2 ? 'h' : 'k',
      })),
    [expressions]
  );

  const { xMin, xMax, yMin, yMax, paths, gridX, gridY } = useMemo(() => {
    const xMin = -xRange;
    const xMax = xRange;
    const samples = 420;
    const ys: number[] = [];

    const series: Array<{ points: Array<{ x: number; y: number } | null>; color: string }> =
      compiled.map((item) => {
        const pts: Array<{ x: number; y: number } | null> = [];
        if (!item.fn) return { points: pts, color: item.color };
        for (let i = 0; i <= samples; i++) {
          const x = xMin + (i / samples) * (xMax - xMin);
          let y = NaN;
          try {
            y = item.fn(x);
          } catch {
            y = NaN;
          }
          if (Number.isFinite(y) && Math.abs(y) < 1e4) {
            pts.push({ x, y });
            ys.push(y);
          } else {
            pts.push(null);
          }
        }
        return { points: pts, color: item.color };
      });

    // Robust y-bounds using clamped percentiles so asymptotes don't flatten the curve
    let yMin = -xRange * 0.65;
    let yMax = xRange * 0.65;
    if (ys.length > 10) {
      ys.sort((a, b) => a - b);
      const low = ys[Math.floor(ys.length * 0.05)];
      const high = ys[Math.floor(ys.length * 0.95)];
      const span = Math.max(high - low, 2);
      const cap = Math.max(xRange * 2.5, 10);
      yMin = Math.max(low - span * 0.2, -cap);
      yMax = Math.min(high + span * 0.2, cap);
      if (yMin >= 0) yMin = Math.min(yMin, -1);
      if (yMax <= 0) yMax = Math.max(yMax, 1);
    }

    const toSvgX = (x: number) => PAD + ((x - xMin) / (xMax - xMin)) * (W - PAD * 2);
    const toSvgY = (y: number) => H - PAD - ((y - yMin) / (yMax - yMin)) * (H - PAD * 2);
    const jumpLimit = (yMax - yMin) * 0.75;

    const paths = series.map((s) => {
      const segs: string[] = [];
      let prev: { x: number; y: number } | null = null;
      let drawing = false;
      for (const p of s.points) {
        if (!p || p.y < yMin - jumpLimit || p.y > yMax + jumpLimit) {
          drawing = false;
          prev = null;
          continue;
        }
        if (prev && Math.abs(p.y - prev.y) > jumpLimit) {
          drawing = false;
        }
        const sx = toSvgX(p.x).toFixed(2);
        const sy = toSvgY(p.y).toFixed(2);
        if (!drawing) {
          segs.push(`M${sx},${sy}`);
          drawing = true;
        } else {
          segs.push(`L${sx},${sy}`);
        }
        prev = p;
      }
      return { d: segs.join(' '), color: s.color };
    });

    const sxStep = niceStep(xMax - xMin);
    const syStep = niceStep(yMax - yMin);
    const gridX: Array<{ val: number; pos: number }> = [];
    for (let v = Math.ceil(xMin / sxStep) * sxStep; v <= xMax; v += sxStep) {
      gridX.push({ val: Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(2)), pos: toSvgX(v) });
    }
    const gridY: Array<{ val: number; pos: number }> = [];
    for (let v = Math.ceil(yMin / syStep) * syStep; v <= yMax; v += syStep) {
      gridY.push({ val: Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(2)), pos: toSvgY(v) });
    }

    return { xMin, xMax, yMin, yMax, paths, gridX, gridY };
  }, [compiled, xRange, H]);

  const toSvgX = (x: number) => PAD + ((x - xMin) / (xMax - xMin)) * (W - PAD * 2);
  const toSvgY = (y: number) => H - PAD - ((y - yMin) / (yMax - yMin)) * (H - PAD * 2);

  const axisXPos = Math.max(PAD, Math.min(W - PAD, toSvgX(0)));
  const axisYPos = Math.max(PAD, Math.min(H - PAD, toSvgY(0)));

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    if (relX < PAD || relX > W - PAD) {
      setHoverX(null);
      return;
    }
    const val = xMin + ((relX - PAD) / (W - PAD * 2)) * (xMax - xMin);
    setHoverX(val);
  };

  const handleDownloadSvg = () => {
    const el = svgRef.current;
    if (!el) return;
    const xml = new XMLSerializer().serializeToString(el);
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tdbg-courbe.svg';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const hoverInfo = useMemo(() => {
    if (hoverX === null) return null;
    return compiled
      .filter((c) => c.fn)
      .map((c) => {
        const y = c.fn!(hoverX);
        const h = 1e-4 * Math.max(1, Math.abs(hoverX));
        const dy = (c.fn!(hoverX + h) - c.fn!(hoverX - h)) / (2 * h);
        return {
          label: c.label,
          color: c.color,
          y: Number.isFinite(y) ? y : null,
          dy: Number.isFinite(dy) ? dy : null,
        };
      });
  }, [hoverX, compiled]);

  return (
    <div className={`my-3 w-full min-w-0 max-w-full rounded-2xl border border-black/10 bg-white p-3.5 text-[#0D0D0D] shadow-sm dark:border-white/12 dark:bg-[#1B1B1B] dark:text-[#ECECEC] ${!compact ? 'max-h-[90vh] overflow-y-auto' : ''}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {!compact ? (
            <div className="inline-flex rounded-xl border border-black/10 bg-black/[0.03] p-0.5 dark:border-white/12 dark:bg-white/[0.05]">
              <button
                type="button"
                onClick={() => setActiveTab('plot')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                  activeTab === 'plot'
                    ? 'bg-white text-[#0D0D0D] shadow-xs dark:bg-[#2F2F2F] dark:text-white'
                    : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#A4A4A4] dark:hover:text-white'
                }`}
              >
                <LineChart className="h-3.5 w-3.5" />
                <span>Traceur de courbes</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('calc')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                  activeTab === 'calc'
                    ? 'bg-white text-[#0D0D0D] shadow-xs dark:bg-[#2F2F2F] dark:text-white'
                    : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#A4A4A4] dark:hover:text-white'
                }`}
              >
                <Calculator className="h-3.5 w-3.5" />
                <span>Calculatrice scientifique</span>
              </button>
            </div>
          ) : (
            <div>
              <p className="text-[13px] font-semibold">Traceur de courbes TDBG</p>
              <p className="text-[11px] text-[#8E8E8E]">Survolez le graphique pour lire (x, f(x)) et f&apos;(x)</p>
            </div>
          )}
        </div>
        <div className="flex items-center gap-1">
          {activeTab === 'plot' && (
            <>
              <button
                type="button"
                onClick={() => setXRange((r) => Math.max(2, Number((r * 0.65).toFixed(1))))}
                title="Zoom avant"
                className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setXRange((r) => Math.min(100, Number((r * 1.5).toFixed(1))))}
                title="Zoom arrière"
                className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setXRange(10)}
                title="Réinitialiser le zoom"
                className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleDownloadSvg}
                title="Télécharger la courbe (SVG)"
                className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
              >
                <Download className="h-4 w-4" />
              </button>
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="rounded-lg p-1.5 text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {!compact && activeTab === 'calc' ? (
        <ScientificCalculator
          onSendToPlotter={(newExpr) => {
            setExpressions((prev) => {
              const cleaned = prev.filter((p) => p.trim() && p.trim() !== newExpr);
              return [newExpr, ...cleaned].slice(0, 4);
            });
            setActiveTab('plot');
          }}
        />
      ) : (
        <>
      {/* Expression inputs */}
      <div className="mb-2.5 space-y-1.5">
        {expressions.map((expr, idx) => {
          const valid = Boolean(compiled[idx]?.fn) || !expr.trim();
          const label = idx === 0 ? 'f' : idx === 1 ? 'g' : idx === 2 ? 'h' : 'k';
          return (
            <div key={idx} className="flex items-center gap-2">
              <span
                className="inline-flex h-6 w-12 shrink-0 items-center justify-center rounded-md text-[11.5px] font-semibold text-white"
                style={{ backgroundColor: CURVE_COLORS[idx % CURVE_COLORS.length] }}
              >
                {label}(x)=
              </span>
              <input
                type="text"
                value={expr}
                onChange={(e) =>
                  setExpressions((prev) => prev.map((p, i) => (i === idx ? e.target.value : p)))
                }
                placeholder="ex: x^2 - 2x - 3, sin(x), 1/(x-1)"
                className={`min-w-0 flex-1 rounded-lg border bg-transparent px-2.5 py-1 font-mono text-[13px] focus:outline-none ${
                  valid
                    ? 'border-black/12 focus:border-[var(--tdbg-accent)] dark:border-white/15'
                    : 'border-red-500/60'
                }`}
              />
              {expressions.length > 1 && (
                <button
                  type="button"
                  onClick={() => setExpressions((prev) => prev.filter((_, i) => i !== idx))}
                  aria-label="Supprimer cette courbe"
                  className="rounded-lg p-1 text-[#8E8E8E] hover:bg-black/5 hover:text-red-500 dark:hover:bg-white/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!compact && (
        <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
          {expressions.length < 4 && (
            <button
              type="button"
              onClick={() => setExpressions((prev) => [...prev, '2*x + 1'])}
              className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
            >
              <Plus className="h-3 w-3" />
              Ajouter courbe
            </button>
          )}
          {['x^2 - 2*x - 3', 'sin(x)', '1/(x-1)', 'exp(-x^2/4)'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setExpressions([preset])}
              className="rounded-full bg-black/5 px-2.5 py-1 font-mono text-[11px] hover:bg-black/10 dark:bg-white/8 dark:hover:bg-white/15"
            >
              {preset}
            </button>
          ))}
        </div>
      )}

      <div className="relative overflow-hidden rounded-xl border border-black/8 bg-[#FAFAFA] dark:border-white/10 dark:bg-[#141414]">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverX(null)}
          className="block h-auto w-full select-none touch-pan-y"
          role="img"
          aria-label="Graphique mathématique interactif"
        >
          <rect x={0} y={0} width={W} height={H} fill="transparent" />
          {/* Grid lines */}
          {gridX.map((g) => (
            <g key={`gx-${g.val}`}>
              <line
                x1={g.pos}
                y1={PAD}
                x2={g.pos}
                y2={H - PAD}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeWidth={1}
              />
              {g.val !== 0 && (
                <text
                  x={g.pos}
                  y={Math.min(H - 12, axisYPos + 15)}
                  textAnchor="middle"
                  fontSize={10}
                  fill="currentColor"
                  fillOpacity={0.55}
                >
                  {g.val}
                </text>
              )}
            </g>
          ))}
          {gridY.map((g) => (
            <g key={`gy-${g.val}`}>
              <line
                x1={PAD}
                y1={g.pos}
                x2={W - PAD}
                y2={g.pos}
                stroke="currentColor"
                strokeOpacity={0.08}
                strokeWidth={1}
              />
              {g.val !== 0 && (
                <text
                  x={Math.max(26, axisXPos - 8)}
                  y={g.pos + 3}
                  textAnchor="end"
                  fontSize={10}
                  fill="currentColor"
                  fillOpacity={0.55}
                >
                  {g.val}
                </text>
              )}
            </g>
          ))}

          {/* Axes */}
          <line x1={PAD} y1={axisYPos} x2={W - PAD} y2={axisYPos} stroke="currentColor" strokeOpacity={0.45} strokeWidth={1.4} />
          <line x1={axisXPos} y1={PAD} x2={axisXPos} y2={H - PAD} stroke="currentColor" strokeOpacity={0.45} strokeWidth={1.4} />
          <text x={W - PAD + 10} y={axisYPos + 4} fontSize={11} fontStyle="italic" fill="currentColor" fillOpacity={0.75}>x</text>
          <text x={axisXPos + 6} y={PAD - 8} fontSize={11} fontStyle="italic" fill="currentColor" fillOpacity={0.75}>y</text>

          {/* Clipped curves */}
          <clipPath id="tdbg-plot-clip">
            <rect x={PAD} y={PAD} width={W - PAD * 2} height={H - PAD * 2} />
          </clipPath>
          <g clipPath="url(#tdbg-plot-clip)">
            {paths.map((p, idx) =>
              p.d ? (
                <path
                  key={idx}
                  d={p.d}
                  fill="none"
                  stroke={p.color}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ) : null
            )}
          </g>

          {/* Interactive crosshair */}
          {hoverX !== null && (
            <g>
              <line
                x1={toSvgX(hoverX)}
                y1={PAD}
                x2={toSvgX(hoverX)}
                y2={H - PAD}
                stroke="currentColor"
                strokeOpacity={0.35}
                strokeDasharray="4 3"
              />
              {hoverInfo?.map((pt) => {
                if (pt.y === null || pt.y < yMin || pt.y > yMax) return null;
                return (
                  <circle
                    key={pt.label}
                    cx={toSvgX(hoverX)}
                    cy={toSvgY(pt.y)}
                    r={4.5}
                    fill={pt.color}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                  />
                );
              })}
            </g>
          )}
        </svg>

        {hoverX !== null && hoverInfo && hoverInfo.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-t border-black/8 px-3 py-1.5 font-mono text-[11px] dark:border-white/10">
            <span className="font-semibold">x = {hoverX.toFixed(2)}</span>
            {hoverInfo.map((pt) => (
              <span key={pt.label} style={{ color: pt.color }}>
                {pt.label}(x) = {pt.y !== null ? pt.y.toFixed(2) : '∅'}
                {pt.dy !== null ? ` · ${pt.label}' = ${pt.dy.toFixed(2)}` : ''}
              </span>
            ))}
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
}
