import React, { useId } from 'react';

interface TdbgCompanionProps {
  active?: boolean;
  listening?: boolean;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
  labelText?: string;
  className?: string;
}

const SIZE_MAP = {
  sm: 74,
  md: 98,
  lg: 126,
};

/**
 * TDBG ALPHA — Refined matte-titanium humanoid robot inspired by the TDBG AI emblem.
 * Designed with clean sculpted armor panels, subtle etched circuit details, calm eyes,
 * and "TDBG ALPHA" engraved directly on its head crown — intentionally non-luminous.
 */
export const TdbgCompanion = React.memo(function TdbgCompanion({
  active = false,
  listening = false,
  size = 'md',
  showLabel = true,
  labelText,
  className = '',
}: TdbgCompanionProps) {
  const uid = useId().replace(/:/g, '');
  const isEnergized = active || listening;
  const px = SIZE_MAP[size];
  const widthPx = Math.round(px * 1.18);

  const shellGradId = `alpha-shell-${uid}`;
  const sideShadowId = `alpha-shadow-${uid}`;
  const chestGradId = `alpha-chest-${uid}`;
  const neckGradId = `alpha-neck-${uid}`;
  const panelGradId = `alpha-panel-${uid}`;
  const visorBgId = `alpha-visor-${uid}`;
  const helmetBandId = `alpha-band-${uid}`;

  // Subtle matte eye tone shift (never glowing or neon)
  const irisColor = listening ? '#9CA3AF' : active ? '#64748B' : '#475569';
  const irisCore = listening ? '#CBD5E1' : active ? '#94A3B8' : '#64748B';
  const indicatorDot = listening ? '#6B7280' : active ? '#475569' : '#94A3B8';

  return (
    <div
      className={`pointer-events-none flex flex-col items-center justify-center select-none ${className}`}
      aria-label="TDBG ALPHA"
    >
      <div className={`relative ${isEnergized ? 'companion-active' : 'companion-float'}`}>
        <svg
          width={widthPx}
          height={px}
          viewBox="0 0 132 112"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="drop-shadow-[0_6px_12px_rgba(15,23,42,0.16)] dark:drop-shadow-[0_6px_14px_rgba(0,0,0,0.45)]"
        >
          <defs>
            {/* Brushed matte titanium-silver head shell */}
            <linearGradient id={shellGradId} x1="40" y1="18" x2="92" y2="74" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#F1F5F9" />
              <stop offset="35%" stopColor="#D7DEE6" />
              <stop offset="72%" stopColor="#AEB8C4" />
              <stop offset="100%" stopColor="#7C8794" />
            </linearGradient>

            {/* Subtle sculpted cheek contour shading */}
            <linearGradient id={sideShadowId} x1="42" y1="36" x2="90" y2="66" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#64748B" stopOpacity="0.28" />
              <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0" />
              <stop offset="100%" stopColor="#334155" stopOpacity="0.34" />
            </linearGradient>

            {/* Sculpted matte armor torso & pauldrons */}
            <linearGradient id={chestGradId} x1="66" y1="74" x2="66" y2="110" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#DFE5EC" />
              <stop offset="48%" stopColor="#B8C2CE" />
              <stop offset="100%" stopColor="#6E7A89" />
            </linearGradient>

            {/* Anodized graphite neck */}
            <linearGradient id={neckGradId} x1="54" y1="64" x2="78" y2="82" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1E293B" />
              <stop offset="50%" stopColor="#334155" />
              <stop offset="100%" stopColor="#0F172A" />
            </linearGradient>

            {/* Matte slate neural engineering panel */}
            <linearGradient id={panelGradId} x1="66" y1="22" x2="90" y2="48" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#1E293B" />
            </linearGradient>

            {/* Dark matte eye sockets */}
            <linearGradient id={visorBgId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0F172A" />
              <stop offset="100%" stopColor="#1E293B" />
            </linearGradient>

            {/* Anodized dark head crown engraving band */}
            <linearGradient id={helmetBandId} x1="28" y1="4" x2="104" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1F2937" />
              <stop offset="50%" stopColor="#0F172A" />
              <stop offset="100%" stopColor="#1F2937" />
            </linearGradient>
          </defs>

          {/* Subtle grounded elliptical shadow below torso */}
          <ellipse cx="66" cy="107" rx="38" ry="3.2" fill="#0F172A" fillOpacity="0.14" />

          {/* Outer shoulder pauldrons */}
          <path
            d="M18 106 C19 86 28 77 45 75 L48 106 Z"
            fill="#94A3B8"
            stroke="#475569"
            strokeWidth="1.2"
          />
          <path
            d="M114 106 C113 86 104 77 87 75 L84 106 Z"
            fill="#94A3B8"
            stroke="#475569"
            strokeWidth="1.2"
          />
          {/* Shoulder hinge seams */}
          <path d="M27 104 C28 90 34 83 44 80" stroke="#475569" strokeWidth="1" strokeLinecap="round" opacity="0.7" />
          <path d="M105 104 C104 90 98 83 88 80" stroke="#475569" strokeWidth="1" strokeLinecap="round" opacity="0.7" />

          {/* Center torso armor bust */}
          <path
            d="M27 106 C29 85 43 76 66 76 C89 76 103 85 105 106 Z"
            fill={`url(#${chestGradId})`}
            stroke="#475569"
            strokeWidth="1.35"
          />
          {/* Collarbone sculpted armor bevel */}
          <path
            d="M42 79 C50 86 58 89 66 89 C74 89 82 86 90 79"
            stroke="#64748B"
            strokeWidth="1.2"
            strokeLinecap="round"
            fill="none"
          />
          {/* Chest seam lines */}
          <path
            d="M44 105 L47 89 M88 105 L85 89"
            stroke="#64748B"
            strokeWidth="1"
            strokeOpacity="0.65"
            strokeLinecap="round"
          />
          {/* Matte recessed sternum hexagonal plate */}
          <path
            d="M66 90 L73 94 L73 101 L66 104 L59 101 L59 94 Z"
            fill="#1E293B"
            stroke="#64748B"
            strokeWidth="1.1"
          />
          <path
            d="M66 93.2 L70 95.5 L70 99.2 L66 101.2 L62 99.2 L62 95.5 Z"
            fill="#334155"
            stroke="#94A3B8"
            strokeWidth="0.7"
          />

          {/* Articulated mechanical neck with dark ribbed hydraulics */}
          <path d="M55 66 L77 66 L80 80 C74 83 58 83 52 80 Z" fill={`url(#${neckGradId})`} stroke="#475569" strokeWidth="1" />
          <path d="M54 71 Q66 73 78 71 M53 75.5 Q66 77.5 79 75.5" stroke="#64748B" strokeWidth="0.95" fill="none" />
          {/* Side tendon rods */}
          <line x1="56" y1="67" x2="54" y2="80" stroke="#94A3B8" strokeWidth="1.1" strokeOpacity="0.6" />
          <line x1="76" y1="67" x2="78" y2="80" stroke="#94A3B8" strokeWidth="1.1" strokeOpacity="0.6" />

          {/* Precision cylindrical audio/sensor ear modules */}
          <g>
            <rect x="33" y="40" width="8" height="19" rx="3.8" fill="#475569" stroke="#334155" strokeWidth="1.2" />
            <rect x="35" y="44" width="3.5" height="11" rx="1.6" fill="#94A3B8" opacity="0.65" />
            <circle cx="37" cy="49.5" r="1.4" fill="#1E293B" />
          </g>
          <g>
            <rect x="91" y="40" width="8" height="19" rx="3.8" fill="#475569" stroke="#334155" strokeWidth="1.2" />
            <rect x="93.5" y="44" width="3.5" height="11" rx="1.6" fill="#94A3B8" opacity="0.65" />
            <circle cx="95" cy="49.5" r="1.4" fill="#1E293B" />
          </g>

          {/* Sculpted humanoid metallic head */}
          <path
            d="M40 42 C40 24 51 17 66 17 C81 17 92 24 92 42 C92 52 88 60 80 66 C75 70 71 71.5 66 71.5 C61 71.5 57 70 52 66 C44 60 40 52 40 42 Z"
            fill={`url(#${shellGradId})`}
            stroke="#475569"
            strokeWidth="1.5"
          />
          <path
            d="M40 42 C40 24 51 17 66 17 C81 17 92 24 92 42 C92 52 88 60 80 66 C75 70 71 71.5 66 71.5 C61 71.5 57 70 52 66 C44 60 40 52 40 42 Z"
            fill={`url(#${sideShadowId})`}
          />

          {/* Subtle left forehead specular highlight (matte brushed finish, not luminous) */}
          <path
            d="M46 31 C49 24 56 21 63 21"
            stroke="#FFFFFF"
            strokeWidth="1.4"
            strokeOpacity="0.55"
            strokeLinecap="round"
            fill="none"
          />

          {/* Right cranium matte slate neural engineering inlay (non-luminous etched silver traces) */}
          <path
            d="M66 18.8 C79 19 90 25 90.2 40 L90.2 42.5 L66 42.5 Z"
            fill={`url(#${panelGradId})`}
            stroke="#475569"
            strokeWidth="1"
          />
          <g strokeLinecap="round" fill="none" opacity="0.72">
            <path d="M69 24.5 Q75 21.5 80 26 Q84 29 82 35" stroke="#94A3B8" strokeWidth="1.15" />
            <path d="M68.5 31 Q74 28.5 77 33 Q80 37 86.5 36" stroke="#64748B" strokeWidth="1.1" />
            <path d="M72 38.2 Q78 35.5 83.5 39.2" stroke="#CBD5E1" strokeWidth="1" />
            <circle cx="75.5" cy="24.2" r="1.1" fill="#CBD5E1" />
            <circle cx="82.5" cy="33.5" r="1.1" fill="#94A3B8" />
            <circle cx="71.5" cy="34.5" r="0.95" fill="#94A3B8" />
          </g>

          {/* Refined humanoid face panel seams */}
          <path
            d="M44 35 Q54 32 66 33 Q78 32 88 35"
            stroke="#64748B"
            strokeWidth="0.95"
            strokeOpacity="0.65"
            fill="none"
          />
          <path
            d="M42.5 52 C48 61 56 64.5 66 64.5 C76 64.5 84 61 89.5 52"
            stroke="#64748B"
            strokeWidth="0.95"
            strokeOpacity="0.6"
            fill="none"
          />
          {/* Subtle vertical center seam on brow */}
          <line x1="66" y1="20" x2="66" y2="33" stroke="#475569" strokeWidth="0.85" strokeOpacity="0.55" />

          {/* Defined metallic brow ridges */}
          <path d="M46 43.2 L59.5 44.5" stroke="#334155" strokeWidth="1.45" strokeLinecap="round" />
          <path d="M86 43.2 L72.5 44.5" stroke="#334155" strokeWidth="1.45" strokeLinecap="round" />

          {/* Calm non-luminous recessed humanoid eyes */}
          <g className="companion-eye">
            <rect x="46.5" y="45.5" width="13.2" height="5.8" rx="2.9" fill={`url(#${visorBgId})`} stroke="#475569" strokeWidth="0.8" />
            <ellipse cx="53.1" cy="48.4" rx="3.4" ry="1.95" fill={irisColor} />
            <circle cx="53.1" cy="48.4" r="1.2" fill={irisCore} />
            <circle cx="54" cy="47.8" r="0.65" fill="#E2E8F0" opacity="0.8" />
          </g>
          <g className="companion-eye">
            <rect x="72.3" y="45.5" width="13.2" height="5.8" rx="2.9" fill={`url(#${visorBgId})`} stroke="#475569" strokeWidth="0.8" />
            <ellipse cx="78.9" cy="48.4" rx="3.4" ry="1.95" fill={irisColor} />
            <circle cx="78.9" cy="48.4" r="1.2" fill={irisCore} />
            <circle cx="79.8" cy="47.8" r="0.65" fill="#E2E8F0" opacity="0.8" />
          </g>

          {/* Sculpted nose bridge & subtle chin plate */}
          <path d="M66 46.5 L64 55 L68 55" stroke="#475569" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M58.5 60 Q66 61.2 73.5 60" stroke="#334155" strokeWidth="1.4" strokeLinecap="round" fill="none" />
          <path d="M61 65.5 L71 65.5 L68.5 69 L63.5 69 Z" fill="#94A3B8" stroke="#475569" strokeWidth="0.8" opacity="0.7" />

          {/* Cheek technical contour lines */}
          <path d="M44 54 L51 57.5 M88 54 L81 57.5" stroke="#64748B" strokeWidth="0.85" strokeOpacity="0.55" strokeLinecap="round" />

          {/* Integrated matte anodized crown plate directly on the robot's head with crisp "TDBG ALPHA" */}
          <rect
            x="27"
            y="2.5"
            width="78"
            height="16.5"
            rx="8.25"
            fill={`url(#${helmetBandId})`}
            stroke="#64748B"
            strokeWidth="1.3"
          />
          <text
            x="66"
            y="13.8"
            textAnchor="middle"
            fill="#F1F5F9"
            fontSize="9.2"
            fontWeight="700"
            fontFamily="Inter, system-ui, -apple-system, sans-serif"
            letterSpacing="0.9"
          >
            TDBG ALPHA
          </text>
        </svg>
      </div>

      {showLabel && (labelText || isEnergized) && (
        <span className="mt-0.5 inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white/90 px-2.5 py-0.5 text-[11px] font-medium text-[#3D3D3D] dark:border-white/12 dark:bg-[#1E1E1E]/90 dark:text-[#D1D5DB]">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: indicatorDot }}
          />
          {labelText || (listening ? 'Écoute en cours…' : 'Réflexion en cours…')}
        </span>
      )}
    </div>
  );
});
