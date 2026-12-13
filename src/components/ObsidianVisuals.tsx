import React, {useId} from 'react';

/**
 * Geometric cyan-to-slate XAU-FLOW monogram inspired by modern institutional fintech marks.
 */
export const XauFlowBrandMark: React.FC<{className?: string}> = ({className = 'w-7 h-7'}) => {
  const uid = useId();
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={`xf-a-${uid}`} x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="52%" stopColor="#818CF8" />
          <stop offset="100%" stopColor="#E2E8F0" />
        </linearGradient>
        <linearGradient id={`xf-b-${uid}`} x1="30" y1="5" x2="6" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
      </defs>
      <path
        d="M5.5 6.5H13.4L29.5 29.5H21.6L5.5 6.5Z"
        fill={`url(#xf-a-${uid})`}
      />
      <path
        d="M22.2 6.5H30.2L14 29.5H6L22.2 6.5Z"
        fill={`url(#xf-b-${uid})`}
        fillOpacity="0.92"
      />
    </svg>
  );
};

/**
 * Bespoke isometric 3D metallic gold bullion stack for the live Gold Spot hero card.
 */
export const GoldBullionSvg: React.FC<{className?: string}> = ({className = 'w-24 h-16'}) => {
  const uid = useId();
  return (
    <svg
      viewBox="0 0 140 94"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <radialGradient id={`gold-glow-${uid}`} cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor="#FBBF24" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`bar-top-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="45%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id={`bar-front-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="55%" stopColor="#B45309" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>
        <linearGradient id={`bar-side-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
      </defs>

      {/* Warm metallic ambient shadow */}
      <ellipse cx="72" cy="76" rx="56" ry="14" fill={`url(#gold-glow-${uid})`} />

      {/* Back right bullion bar */}
      <g transform="translate(46, 12)">
        <polygon points="18,4 66,18 50,36 2,22" fill={`url(#bar-top-${uid})`} />
        <polygon points="2,22 50,36 44,54 -4,40" fill={`url(#bar-front-${uid})`} />
        <polygon points="66,18 72,36 56,54 50,36" fill={`url(#bar-side-${uid})`} />
        <polygon points="19,8 59,20 48,32 8,20" fill="#FEF9C3" fillOpacity="0.28" />
      </g>

      {/* Front left stacked bullion bar */}
      <g transform="translate(10, 26)">
        <polygon points="22,6 76,22 58,42 4,26" fill={`url(#bar-top-${uid})`} />
        <polygon points="4,26 58,42 52,60 -2,44" fill={`url(#bar-front-${uid})`} />
        <polygon points="76,22 82,40 64,60 58,42" fill={`url(#bar-side-${uid})`} />
        <polygon points="24,11 67,24 55,37 12,24" fill="#FEF9C3" fillOpacity="0.34" />
        {/* Fine gold specular glint */}
        <path d="M22 10 L44 17" stroke="#FFFFFF" strokeOpacity="0.72" strokeWidth="1.6" strokeLinecap="round" />
      </g>
    </svg>
  );
};

/**
 * Glowing concentric target bullseye icon for the Active Signal Ticket card.
 */
export const SignalTargetSvg: React.FC<{
  direction: 'CALL' | 'PUT';
  className?: string;
}> = ({direction, className = 'w-16 h-16'}) => {
  const uid = useId();
  const accent = direction === 'CALL' ? '#10B981' : '#F43F5E';
  const bright = direction === 'CALL' ? '#34D399' : '#FB7185';
  return (
    <svg viewBox="0 0 84 84" fill="none" aria-hidden="true" className={className}>
      <defs>
        <radialGradient id={`tg-glow-${uid}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.35" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="42" cy="42" r="38" fill={`url(#tg-glow-${uid})`} />
      <circle cx="42" cy="42" r="30" stroke={accent} strokeOpacity="0.32" strokeWidth="1.5" />
      <circle cx="42" cy="42" r="21" stroke={accent} strokeOpacity="0.52" strokeWidth="1.75" />
      <circle cx="42" cy="42" r="12" stroke={bright} strokeOpacity="0.8" strokeWidth="1.75" />
      <circle cx="42" cy="42" r="4.5" fill={bright} />
      {/* Precision dart arrow */}
      <path
        d="M65 19L45 39"
        stroke={bright}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M65 19L56 19M65 19L65 28"
        stroke={bright}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * Real-data smooth SVG area sparkline for live XAU/USD candles or Demo ₹ equity curve.
 */
export const MiniSparklineSvg: React.FC<{
  values: number[];
  positive?: boolean;
  className?: string;
}> = ({values, positive = true, className = 'w-full h-14'}) => {
  const uid = useId();
  const safeValues = values.length >= 2 ? values : [1, 1.002, 1.001, 1.004];
  const min = Math.min(...safeValues);
  const max = Math.max(...safeValues);
  const span = max - min || 1;

  const width = 200;
  const height = 64;
  const padX = 4;
  const padY = 8;
  const usableW = width - padX * 2;
  const usableH = height - padY * 2;

  const coords = safeValues.map((v, idx) => {
    const x = padX + (idx / Math.max(1, safeValues.length - 1)) * usableW;
    const y = padY + usableH - ((v - min) / span) * usableH;
    return {x, y};
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${height} L${coords[0].x.toFixed(1)},${height} Z`;
  const last = coords[coords.length - 1];

  const stroke = positive ? '#10B981' : '#F43F5E';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={`spk-fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.34" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spk-fill-${uid})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r="3.2" fill={stroke} />
      <circle cx={last.x} cy={last.y} r="6.5" fill={stroke} fillOpacity="0.24" />
    </svg>
  );
};
