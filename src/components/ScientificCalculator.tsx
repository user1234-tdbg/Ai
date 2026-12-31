import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Atom,
  Calculator,
  Check,
  Copy,
  Delete,
  FlaskConical,
  History,
  Keyboard,
  LineChart,
  Search,
  Trash2,
} from 'lucide-react';
import {
  SCI_CONSTANTS,
  UNIT_FAMILIES,
  computeMolarMass,
  evaluateScientificExpression,
  formatSciNumber,
  type AngleMode,
  type DisplayFormat,
} from '../lib/sciCalcEngine.ts';

interface HistoryItem {
  id: string;
  expr: string;
  rawResult: number;
  formatted: string;
  angleMode: AngleMode;
}

const HISTORY_KEY = 'tdbg_sci_calc_history_v1';

function loadHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: HistoryItem[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore storage quota errors
  }
}

interface ScientificCalculatorProps {
  onSendToPlotter?: (expr: string) => void;
}

type CalcTab = 'calc' | 'constants' | 'chem' | 'units';

export function ScientificCalculator({ onSendToPlotter }: ScientificCalculatorProps) {
  const [subTab, setSubTab] = useState<CalcTab>('calc');
  const [expr, setExpr] = useState('');
  const [lastResult, setLastResult] = useState<number | null>(null);
  const [ans, setAns] = useState<number>(0);
  const [memory, setMemory] = useState<number>(0);
  const [angleMode, setAngleMode] = useState<AngleMode>('DEG');
  const [displayFormat, setDisplayFormat] = useState<DisplayFormat>('NORM');
  const [shift, setShift] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>(() => loadHistory());

  // Constants tab state
  const [constQuery, setConstQuery] = useState('');
  const [constCat, setConstCat] = useState<'all' | 'math' | 'phys' | 'chim'>('all');

  // Chemistry tab state
  const [formula, setFormula] = useState('H2SO4');
  const [chemConc, setChemConc] = useState('0.01');
  const [chemN, setChemN] = useState('0.5');
  const [chemV, setChemV] = useState('0.25');

  // Units tab state
  const [unitFamId, setUnitFamId] = useState(UNIT_FAMILIES[0].id);
  const [unitVal, setUnitVal] = useState('1');
  const [unitFrom, setUnitFrom] = useState(UNIT_FAMILIES[0].units[0].id);
  const [unitTo, setUnitTo] = useState(UNIT_FAMILIES[0].units[2].id);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const cursorRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [allowSystemKeyboard, setAllowSystemKeyboard] = useState(false);

  const isTouchLike = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(
      window.matchMedia?.('(pointer: coarse)').matches ||
      window.matchMedia?.('(hover: none)').matches
    );
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const liveEval = useMemo(() => {
    if (!expr.trim()) return null;
    if (/\bx\b/i.test(expr)) return null;
    return evaluateScientificExpression(expr, { angleMode, ans, memory });
  }, [expr, angleMode, ans, memory]);

  const hasVariableX = useMemo(() => /\bx\b/i.test(expr) && !/exp|max|hex/i.test(expr.replace(/\bx\b/gi, '')), [expr]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      // Ignore clipboard failure
    }
  };

  const insertToken = (tok: string) => {
    setErrorMsg(null);
    const el = inputRef.current;
    // On mobile/tablet, never force focus() or the OS virtual keyboard pops up over the keypad!
    const useDomSelection = el && (!isTouchLike || allowSystemKeyboard) && document.activeElement === el;
    const start = useDomSelection
      ? (el.selectionStart ?? expr.length)
      : cursorRef.current !== null
      ? Math.min(cursorRef.current, expr.length)
      : expr.length;
    const end = useDomSelection
      ? (el.selectionEnd ?? start)
      : start;
    const next = expr.slice(0, start) + tok + expr.slice(end);
    const nextPos = start + tok.length;
    cursorRef.current = nextPos;
    setExpr(next);
    if (el && (!isTouchLike || allowSystemKeyboard)) {
      window.requestAnimationFrame(() => {
        el.focus();
        try {
          el.setSelectionRange(nextPos, nextPos);
        } catch {
          // Ignore selection errors
        }
      });
    }
  };

  const handleEvaluate = () => {
    const trimmed = expr.trim();
    if (!trimmed) return;
    if (hasVariableX && onSendToPlotter) {
      onSendToPlotter(trimmed);
      return;
    }
    const res = evaluateScientificExpression(trimmed, { angleMode, ans, memory });
    if (!res.ok || res.value === undefined) {
      setErrorMsg(res.error || 'Expression invalide');
      return;
    }
    setErrorMsg(null);
    setLastResult(res.value);
    setAns(res.value);
    const formatted = formatSciNumber(res.value, displayFormat);
    const item: HistoryItem = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      expr: trimmed,
      rawResult: res.value,
      formatted,
      angleMode,
    };
    setHistory((prev) => {
      const next = [item, ...prev.filter((h) => h.expr !== trimmed)].slice(0, 30);
      saveHistory(next);
      return next;
    });
  };

  const handleBackspace = () => {
    setErrorMsg(null);
    const el = inputRef.current;
    const useDomSelection = el && (!isTouchLike || allowSystemKeyboard) && document.activeElement === el;
    const start = useDomSelection
      ? (el.selectionStart ?? expr.length)
      : cursorRef.current !== null
      ? Math.min(cursorRef.current, expr.length)
      : expr.length;
    const end = useDomSelection ? (el.selectionEnd ?? start) : start;
    if (start !== end) {
      setExpr(expr.slice(0, start) + expr.slice(end));
      cursorRef.current = start;
      if (el && (!isTouchLike || allowSystemKeyboard)) {
        window.requestAnimationFrame(() => {
          try {
            el.setSelectionRange(start, start);
          } catch {
            // ignore
          }
        });
      }
      return;
    }
    if (start === 0) return;
    const nextPos = start - 1;
    cursorRef.current = nextPos;
    setExpr(expr.slice(0, nextPos) + expr.slice(end));
    if (el && (!isTouchLike || allowSystemKeyboard)) {
      window.requestAnimationFrame(() => {
        try {
          el.setSelectionRange(nextPos, nextPos);
        } catch {
          // ignore
        }
      });
    }
  };

  const handleClear = () => {
    setExpr('');
    cursorRef.current = 0;
    setLastResult(null);
    setErrorMsg(null);
  };

  const activeDisplayedResult =
    lastResult !== null
      ? formatSciNumber(lastResult, displayFormat)
      : liveEval?.ok && liveEval.value !== undefined
      ? formatSciNumber(liveEval.value, displayFormat)
      : '';

  // Memory helpers using current value (or live eval)
  const currentNumericValue = (): number | null => {
    if (liveEval?.ok && liveEval.value !== undefined) return liveEval.value;
    if (lastResult !== null) return lastResult;
    return null;
  };

  const filteredConstants = useMemo(() => {
    const q = constQuery.trim().toLowerCase();
    return SCI_CONSTANTS.filter((c) => {
      if (constCat !== 'all' && c.category !== constCat) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.symbol.toLowerCase().includes(q) ||
        c.key.toLowerCase().includes(q) ||
        c.unit.toLowerCase().includes(q)
      );
    });
  }, [constQuery, constCat]);

  const molarResult = useMemo(() => computeMolarMass(formula), [formula]);
  const phResult = useMemo(() => {
    const c = Number(chemConc.replace(',', '.'));
    if (!Number.isFinite(c) || c <= 0) return null;
    const ph = -Math.log10(c);
    return { ph, poh: 14 - ph, oh: Math.pow(10, -(14 - ph)) };
  }, [chemConc]);
  const concResult = useMemo(() => {
    const n = Number(chemN.replace(',', '.'));
    const v = Number(chemV.replace(',', '.'));
    if (!Number.isFinite(n) || !Number.isFinite(v) || v <= 0) return null;
    return n / v;
  }, [chemN, chemV]);

  const activeFamily = useMemo(
    () => UNIT_FAMILIES.find((f) => f.id === unitFamId) || UNIT_FAMILIES[0],
    [unitFamId]
  );

  const unitConverted = useMemo(() => {
    const v = Number(unitVal.replace(',', '.'));
    if (!Number.isFinite(v)) return '';
    const uFrom = activeFamily.units.find((u) => u.id === unitFrom) || activeFamily.units[0];
    const uTo = activeFamily.units.find((u) => u.id === unitTo) || activeFamily.units[0];
    const base = uFrom.toBase(v);
    const out = uTo.fromBase(base);
    return formatSciNumber(out, 'NORM');
  }, [activeFamily, unitVal, unitFrom, unitTo]);

  const btnBase =
    'flex h-9 sm:h-10 items-center justify-center rounded-xl text-[12.5px] sm:text-[13px] font-medium transition-colors active:scale-[0.97] select-none';
  const btnNum = `${btnBase} bg-black/[0.045] text-[#0D0D0D] hover:bg-black/10 dark:bg-white/[0.08] dark:text-[#ECECEC] dark:hover:bg-white/15`;
  const btnFn = `${btnBase} bg-black/[0.025] text-[#3D3D3D] border border-black/8 hover:bg-black/[0.07] dark:bg-white/[0.04] dark:text-[#C4C4C4] dark:border-white/10 dark:hover:bg-white/10`;
  const btnOp = `${btnBase} bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)] font-semibold hover:opacity-90`;
  const btnEq = `${btnBase} bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)] font-semibold hover:opacity-90`;

  const cycleFormat = () => {
    const order: DisplayFormat[] = ['NORM', 'SCI', 'ENG', 'FRAC'];
    const next = order[(order.indexOf(displayFormat) + 1) % order.length];
    setDisplayFormat(next);
  };

  return (
    <div className="space-y-3">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-black/10 bg-black/[0.03] p-0.5 dark:border-white/10 dark:bg-white/[0.04]">
          {(
            [
              { id: 'calc', label: 'Calculatrice', Icon: Calculator },
              { id: 'constants', label: 'Constantes', Icon: Atom },
              { id: 'chem', label: 'Chimie', Icon: FlaskConical },
              { id: 'units', label: 'Unités', Icon: ArrowLeftRight },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  active
                    ? 'bg-white text-[#0D0D0D] shadow-xs dark:bg-[#2F2F2F] dark:text-white'
                    : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#A4A4A4] dark:hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {subTab === 'calc' && (
          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-black/10 p-0.5 text-[10.5px] font-semibold dark:border-white/12">
              {(['DEG', 'RAD', 'GRAD'] as AngleMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAngleMode(m)}
                  className={`rounded-md px-1.5 py-0.5 transition-colors ${
                    angleMode === m
                      ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                      : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={cycleFormat}
              title="Changer le format d’affichage (Normal / Scientifique / Ingénieur / Fraction)"
              className="rounded-lg border border-black/10 px-2 py-1 text-[10.5px] font-semibold text-[#3D3D3D] hover:bg-black/5 dark:border-white/12 dark:text-[#D4D4D4] dark:hover:bg-white/10"
            >
              {displayFormat}
            </button>
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              title="Historique des calculs"
              className={`rounded-lg border p-1 transition-colors ${
                showHistory
                  ? 'border-[var(--tdbg-accent)] bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)]'
                  : 'border-black/10 text-[#5D5D5D] hover:bg-black/5 dark:border-white/12 dark:text-[#B4B4B4] dark:hover:bg-white/10'
              }`}
            >
              <History className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* TAB 1: CALCULATRICE SCIENTIFIQUE */}
      {subTab === 'calc' && (
        <div className="space-y-2.5">
          {/* Screen */}
          <div className="rounded-2xl border border-black/10 bg-[#FAFAFA] p-3 dark:border-white/12 dark:bg-[#141414]">
            <div className="mb-1 flex items-center justify-between text-[10.5px] font-mono text-[#8E8E8E]">
              <div className="flex items-center gap-2">
                <span>{angleMode}</span>
                <span>·</span>
                <span>{displayFormat}</span>
                {memory !== 0 && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-[var(--tdbg-accent-link)]">
                      M = {formatSciNumber(memory, 'NORM')}
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {isTouchLike && (
                  <button
                    type="button"
                    onClick={() => {
                      setAllowSystemKeyboard((prev) => {
                        const next = !prev;
                        if (next) {
                          window.setTimeout(() => inputRef.current?.focus(), 40);
                        } else {
                          inputRef.current?.blur();
                        }
                        return next;
                      });
                    }}
                    title={allowSystemKeyboard ? 'Masquer le clavier du téléphone' : 'Afficher le clavier du téléphone'}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                      allowSystemKeyboard
                        ? 'bg-[var(--tdbg-accent-soft)] text-[var(--tdbg-accent-link)]'
                        : 'hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <Keyboard className="h-3 w-3" />
                    <span>{allowSystemKeyboard ? 'Clavier ON' : 'Clavier'}</span>
                  </button>
                )}
                {activeDisplayedResult && (
                  <button
                    type="button"
                    onClick={() => void copyText('res', activeDisplayedResult)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    {copiedKey === 'res' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedKey === 'res' ? 'Copié' : 'Copier'}
                  </button>
                )}
              </div>
            </div>

            <input
              ref={inputRef}
              type="text"
              inputMode={allowSystemKeyboard ? 'text' : 'none'}
              readOnly={isTouchLike && !allowSystemKeyboard}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              value={expr}
              onChange={(e) => {
                setExpr(e.target.value);
                cursorRef.current = e.target.selectionStart ?? e.target.value.length;
                setErrorMsg(null);
              }}
              onClick={(e) => {
                const pos = e.currentTarget.selectionStart;
                if (pos !== null) cursorRef.current = pos;
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleEvaluate();
                } else if (e.key === 'Escape') {
                  handleClear();
                }
              }}
              placeholder="Utilisez les touches ci-dessous (ex: 2×sin(30)+ln(e²))"
              className="w-full bg-transparent font-mono text-[15px] sm:text-[17px] text-[#0D0D0D] placeholder:text-[#8E8E8E]/70 focus:outline-none dark:text-[#ECECEC]"
            />

            <div className="mt-1.5 flex min-h-[28px] items-center justify-between gap-2">
              <div className="truncate font-mono text-[18px] sm:text-[22px] font-semibold tabular-nums text-[#0D0D0D] dark:text-white">
                {errorMsg ? (
                  <span className="text-[13px] font-medium text-red-500">{errorMsg}</span>
                ) : activeDisplayedResult ? (
                  <span>= {activeDisplayedResult}</span>
                ) : hasVariableX ? (
                  <span className="text-[12.5px] font-normal text-[#8E8E8E]">
                    Expression en x prête à tracer
                  </span>
                ) : (
                  <span className="text-[#8E8E8E]/50">0</span>
                )}
              </div>

              {hasVariableX && onSendToPlotter && (
                <button
                  type="button"
                  onClick={() => onSendToPlotter(expr.trim())}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[var(--tdbg-accent)] px-2.5 py-1 text-[11px] font-medium text-[var(--tdbg-accent-fg)] hover:opacity-90"
                >
                  <LineChart className="h-3 w-3" />
                  Tracer
                </button>
              )}
            </div>
          </div>

          {showHistory && (
            <div className="max-h-40 overflow-y-auto rounded-xl border border-black/10 bg-[#FAFAFA] p-2 dark:border-white/10 dark:bg-[#141414]">
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold text-[#5D5D5D] dark:text-[#B4B4B4]">
                  Historique ({history.length})
                </span>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([]);
                      saveHistory([]);
                    }}
                    className="inline-flex items-center gap-1 text-[10.5px] text-red-500 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    Effacer
                  </button>
                )}
              </div>
              {history.length === 0 ? (
                <p className="px-1 py-2 text-[11.5px] text-[#8E8E8E]">Aucun calcul enregistré.</p>
              ) : (
                <div className="space-y-1">
                  {history.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => {
                        setExpr(h.expr);
                        setLastResult(h.rawResult);
                        setErrorMsg(null);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left font-mono text-[11.5px] hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <span className="truncate text-[#5D5D5D] dark:text-[#B4B4B4]">{h.expr}</span>
                      <span className="shrink-0 font-semibold text-[#0D0D0D] dark:text-white">
                        = {h.formatted}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Memory & Scientific Quick Row */}
          <div className="grid grid-cols-6 gap-1.5">
            <button
              type="button"
              onClick={() => setShift((s) => !s)}
              className={`${btnBase} text-[11px] font-semibold ${
                shift
                  ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                  : 'border border-black/10 bg-black/[0.03] text-[#3D3D3D] dark:border-white/10 dark:bg-white/[0.05] dark:text-[#C4C4C4]'
              }`}
            >
              2nd
            </button>
            <button type="button" onClick={() => setMemory(0)} className={`${btnFn} text-[11px]`}>
              MC
            </button>
            <button type="button" onClick={() => insertToken('M')} className={`${btnFn} text-[11px]`}>
              MR
            </button>
            <button
              type="button"
              onClick={() => {
                const v = currentNumericValue();
                if (v !== null) setMemory((m) => m + v);
              }}
              className={`${btnFn} text-[11px]`}
            >
              M+
            </button>
            <button
              type="button"
              onClick={() => {
                const v = currentNumericValue();
                if (v !== null) setMemory((m) => m - v);
              }}
              className={`${btnFn} text-[11px]`}
            >
              M−
            </button>
            <button type="button" onClick={() => insertToken('Ans')} className={`${btnFn} text-[11px]`}>
              Ans
            </button>
          </div>

          {/* Main Keypad (6 columns: 2 scientific + 4 classic on desktop/mobile) */}
          <div className="grid grid-cols-6 gap-1.5">
            {/* Row 1 */}
            <button type="button" onClick={() => insertToken(shift ? 'asin(' : 'sin(')} className={btnFn}>
              {shift ? 'sin⁻¹' : 'sin'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'acos(' : 'cos(')} className={btnFn}>
              {shift ? 'cos⁻¹' : 'cos'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'atan(' : 'tan(')} className={btnFn}>
              {shift ? 'tan⁻¹' : 'tan'}
            </button>
            <button type="button" onClick={() => insertToken('(')} className={btnFn}>(</button>
            <button type="button" onClick={() => insertToken(')')} className={btnFn}>)</button>
            <button type="button" onClick={handleClear} className={`${btnBase} bg-red-500/12 text-red-600 font-semibold hover:bg-red-500/20 dark:text-red-400`}>
              AC
            </button>

            {/* Row 2 */}
            <button type="button" onClick={() => insertToken(shift ? 'exp(' : 'ln(')} className={btnFn}>
              {shift ? 'eˣ' : 'ln'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? '10^' : 'log(')} className={btnFn}>
              {shift ? '10ˣ' : 'log'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'cbrt(' : 'sqrt(')} className={btnFn}>
              {shift ? '∛' : '√'}
            </button>
            <button type="button" onClick={() => insertToken('x')} className={btnFn}>x</button>
            <button type="button" onClick={() => insertToken('*10^')} className={btnFn}>×10ⁿ</button>
            <button type="button" onClick={handleBackspace} aria-label="Effacer" className={btnFn}>
              <Delete className="h-4 w-4" />
            </button>

            {/* Row 3 */}
            <button type="button" onClick={() => insertToken(shift ? 'sinh(' : 'π')} className={btnFn}>
              {shift ? 'sinh' : 'π'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'cosh(' : 'e')} className={btnFn}>
              {shift ? 'cosh' : 'e'}
            </button>
            <button type="button" onClick={() => insertToken('7')} className={btnNum}>7</button>
            <button type="button" onClick={() => insertToken('8')} className={btnNum}>8</button>
            <button type="button" onClick={() => insertToken('9')} className={btnNum}>9</button>
            <button type="button" onClick={() => insertToken(' ÷ ')} className={btnOp}>÷</button>

            {/* Row 4 */}
            <button type="button" onClick={() => insertToken(shift ? '^3' : '^2')} className={btnFn}>
              {shift ? 'x³' : 'x²'}
            </button>
            <button type="button" onClick={() => insertToken('^')} className={btnFn}>xʸ</button>
            <button type="button" onClick={() => insertToken('4')} className={btnNum}>4</button>
            <button type="button" onClick={() => insertToken('5')} className={btnNum}>5</button>
            <button type="button" onClick={() => insertToken('6')} className={btnNum}>6</button>
            <button type="button" onClick={() => insertToken(' × ')} className={btnOp}>×</button>

            {/* Row 5 */}
            <button type="button" onClick={() => insertToken(shift ? 'nCr(' : '!')} className={btnFn}>
              {shift ? 'nCr' : 'n!'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'nPr(' : 'abs(')} className={btnFn}>
              {shift ? 'nPr' : '|x|'}
            </button>
            <button type="button" onClick={() => insertToken('1')} className={btnNum}>1</button>
            <button type="button" onClick={() => insertToken('2')} className={btnNum}>2</button>
            <button type="button" onClick={() => insertToken('3')} className={btnNum}>3</button>
            <button type="button" onClick={() => insertToken(' - ')} className={btnOp}>−</button>

            {/* Row 6 */}
            <button type="button" onClick={() => insertToken(shift ? 'pOH(' : 'pH(')} className={btnFn}>
              {shift ? 'pOH' : 'pH'}
            </button>
            <button type="button" onClick={() => insertToken(shift ? 'gcd(' : '%')} className={btnFn}>
              {shift ? 'PGCD' : '%'}
            </button>
            <button type="button" onClick={() => insertToken('0')} className={btnNum}>0</button>
            <button type="button" onClick={() => insertToken('.')} className={btnNum}>.</button>
            <button type="button" onClick={handleEvaluate} className={btnEq}>=</button>
            <button type="button" onClick={() => insertToken(' + ')} className={btnOp}>+</button>
          </div>
          <p className="text-[10.5px] text-[#8E8E8E]">
            Astuce : tapez <span className="font-mono">nCr(10,3)</span>, <span className="font-mono">gcd(24,36)</span>, <span className="font-mono">lcm(6,8)</span>, <span className="font-mono">logb(8,2)</span>, <span className="font-mono">6.022e23</span> ou <span className="font-mono">pH(1e-3)</span>.
          </p>
        </div>
      )}

      {/* TAB 2: CONSTANTES CODATA (MATHS / PHYSIQUE / CHIMIE) */}
      {subTab === 'constants' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[160px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8E8E8E]" />
              <input
                type="text"
                value={constQuery}
                onChange={(e) => setConstQuery(e.target.value)}
                placeholder="Rechercher (Planck, Avogadro, g, R…)"
                className="w-full rounded-xl border border-black/10 bg-transparent py-1.5 pl-8 pr-3 text-[12.5px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/12"
              />
            </div>
            <div className="inline-flex rounded-xl border border-black/10 p-0.5 text-[11px] dark:border-white/12">
              {(['all', 'math', 'phys', 'chim'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setConstCat(cat)}
                  className={`rounded-lg px-2 py-1 font-medium transition-colors ${
                    constCat === cat
                      ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                      : 'text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10'
                  }`}
                >
                  {cat === 'all' ? 'Toutes' : cat === 'math' ? 'Maths' : cat === 'phys' ? 'Physique' : 'Chimie'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid max-h-[300px] gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
            {filteredConstants.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => {
                  setSubTab('calc');
                  insertToken(c.key);
                }}
                className="flex items-center justify-between gap-2 rounded-xl border border-black/8 bg-[#FAFAFA] px-3 py-2 text-left transition-colors hover:border-[var(--tdbg-accent)] hover:bg-[var(--tdbg-accent-soft)] dark:border-white/10 dark:bg-[#141414]"
              >
                <div className="min-w-0">
                  <p className="text-[12.5px] font-semibold">
                    <span className="mr-1.5 font-mono text-[var(--tdbg-accent-link)]">{c.symbol}</span>
                    <span className="text-[11.5px] font-normal text-[#5D5D5D] dark:text-[#B4B4B4]">
                      ({c.key})
                    </span>
                  </p>
                  <p className="truncate text-[11px] text-[#7D7D7D]">{c.name}</p>
                </div>
                <div className="shrink-0 text-right font-mono">
                  <p className="text-[11.5px] font-medium">{formatSciNumber(c.value, 'NORM')}</p>
                  <p className="text-[10px] text-[#8E8E8E]">{c.unit}</p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: OUTILS CHIMIE (MASSE MOLAIRE + pH + CONCENTRATION) */}
      {subTab === 'chem' && (
        <div className="space-y-3">
          {/* Molar mass calculator */}
          <div className="rounded-2xl border border-black/10 bg-[#FAFAFA] p-3 dark:border-white/12 dark:bg-[#141414]">
            <p className="mb-1.5 text-[12.5px] font-semibold">Calculateur de masse molaire</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={formula}
                onChange={(e) => setFormula(e.target.value)}
                placeholder="ex: H2SO4, Ca(OH)2, CuSO4·5H2O"
                className="min-w-[160px] flex-1 rounded-xl border border-black/12 bg-white px-3 py-1.5 font-mono text-[13.5px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
              />
              {molarResult.ok && molarResult.totalMass !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('calc');
                    insertToken(molarResult.totalMass!.toFixed(3));
                  }}
                  className="rounded-xl bg-[var(--tdbg-accent)] px-3 py-1.5 text-[12px] font-semibold text-[var(--tdbg-accent-fg)] hover:opacity-90"
                >
                  {molarResult.totalMass.toFixed(3)} g/mol ↵
                </button>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {['H2O', 'H2SO4', 'NaCl', 'C6H12O6', 'Ca(OH)2', 'CuSO4·5H2O'].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setFormula(ex)}
                  className="rounded-full bg-black/5 px-2 py-0.5 font-mono text-[11px] hover:bg-black/10 dark:bg-white/8 dark:hover:bg-white/15"
                >
                  {ex}
                </button>
              ))}
            </div>
            {molarResult.ok && molarResult.breakdown ? (
              <div className="mt-2.5 flex flex-wrap gap-2 text-[11.5px] font-mono">
                {molarResult.breakdown.map((b) => (
                  <span
                    key={b.element}
                    className="rounded-lg border border-black/8 bg-white px-2 py-1 dark:border-white/10 dark:bg-[#1F1F1F]"
                  >
                    <strong>{b.element}</strong>×{b.count} · {b.percent.toFixed(1)}%
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[11.5px] text-red-500">{molarResult.error}</p>
            )}
          </div>

          {/* pH & Concentration */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-2xl border border-black/10 bg-[#FAFAFA] p-3 dark:border-white/12 dark:bg-[#141414]">
              <p className="mb-1.5 text-[12px] font-semibold">pH / pOH (solution aqueuse 25 °C)</p>
              <label className="text-[11px] text-[#7D7D7D]">[H₃O⁺] (mol/L)</label>
              <input
                type="text"
                value={chemConc}
                onChange={(e) => setChemConc(e.target.value)}
                placeholder="ex: 0.01 ou 1e-4"
                className="mt-0.5 w-full rounded-lg border border-black/12 bg-white px-2.5 py-1 font-mono text-[12.5px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
              />
              {phResult && (
                <div className="mt-2 space-y-0.5 font-mono text-[12px]">
                  <p>
                    <strong>pH</strong> = {phResult.ph.toFixed(2)}{' '}
                    <span className="text-[11px] text-[#8E8E8E]">
                      ({phResult.ph < 6.95 ? 'Acide' : phResult.ph > 7.05 ? 'Basique' : 'Neutre'})
                    </span>
                  </p>
                  <p><strong>pOH</strong> = {phResult.poh.toFixed(2)}</p>
                  <p className="text-[11px] text-[#7D7D7D]">
                    [HO⁻] = {formatSciNumber(phResult.oh, 'SCI')} mol/L
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-black/10 bg-[#FAFAFA] p-3 dark:border-white/12 dark:bg-[#141414]">
              <p className="mb-1.5 text-[12px] font-semibold">Concentration molaire (C = n / V)</p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] text-[#7D7D7D]">n (mol)</label>
                  <input
                    type="text"
                    value={chemN}
                    onChange={(e) => setChemN(e.target.value)}
                    className="mt-0.5 w-full rounded-lg border border-black/12 bg-white px-2 py-1 font-mono text-[12.5px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-[#7D7D7D]">V (L)</label>
                  <input
                    type="text"
                    value={chemV}
                    onChange={(e) => setChemV(e.target.value)}
                    className="mt-0.5 w-full rounded-lg border border-black/12 bg-white px-2 py-1 font-mono text-[12.5px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
                  />
                </div>
              </div>
              {concResult !== null && (
                <p className="mt-2 font-mono text-[13px] font-semibold">
                  C = {formatSciNumber(concResult, 'NORM')} mol/L
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: CONVERTISSEUR D'UNITÉS SI */}
      {subTab === 'units' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {UNIT_FAMILIES.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setUnitFamId(f.id);
                  setUnitFrom(f.units[0].id);
                  setUnitTo(f.units[1]?.id || f.units[0].id);
                }}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  unitFamId === f.id
                    ? 'bg-[var(--tdbg-accent)] text-[var(--tdbg-accent-fg)]'
                    : 'bg-black/5 text-[#4D4D4D] hover:bg-black/10 dark:bg-white/8 dark:text-[#C4C4C4] dark:hover:bg-white/15'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-black/10 bg-[#FAFAFA] p-3.5 dark:border-white/12 dark:bg-[#141414]">
            <div className="grid items-end gap-2 sm:grid-cols-[1fr_auto_1fr]">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#7D7D7D]">Valeur d’entrée</label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={unitVal}
                    onChange={(e) => setUnitVal(e.target.value)}
                    className="min-w-0 flex-1 rounded-xl border border-black/12 bg-white px-3 py-2 font-mono text-[14px] focus:border-[var(--tdbg-accent)] focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
                  />
                  <select
                    value={unitFrom}
                    onChange={(e) => setUnitFrom(e.target.value)}
                    className="rounded-xl border border-black/12 bg-white px-2 py-2 text-[12.5px] font-medium focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
                  >
                    {activeFamily.units.map((u) => (
                      <option key={u.id} value={u.id}>{u.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const prev = unitFrom;
                  setUnitFrom(unitTo);
                  setUnitTo(prev);
                }}
                title="Inverser les unités"
                className="mx-auto inline-flex h-9 w-9 items-center justify-center rounded-xl border border-black/10 bg-white hover:bg-black/5 dark:border-white/15 dark:bg-[#1E1E1E] dark:hover:bg-white/10"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#7D7D7D]">Résultat converti</label>
                <div className="flex gap-1.5">
                  <div className="flex min-w-0 flex-1 items-center rounded-xl border border-black/12 bg-white px-3 py-2 font-mono text-[14px] font-semibold dark:border-white/15 dark:bg-[#1E1E1E]">
                    <span className="truncate">{unitConverted || '—'}</span>
                  </div>
                  <select
                    value={unitTo}
                    onChange={(e) => setUnitTo(e.target.value)}
                    className="rounded-xl border border-black/12 bg-white px-2 py-2 text-[12.5px] font-medium focus:outline-none dark:border-white/15 dark:bg-[#1E1E1E]"
                  >
                    {activeFamily.units.map((u) => (
                      <option key={u.id} value={u.id}>{u.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {unitConverted && (
              <div className="mt-2.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('calc');
                    insertToken(unitConverted.replace(/ × 10\^/g, 'e'));
                  }}
                  className="rounded-lg bg-[var(--tdbg-accent-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--tdbg-accent-link)] hover:opacity-85"
                >
                  Utiliser dans la calculatrice ↵
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
