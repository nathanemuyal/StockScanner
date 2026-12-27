import type { ReactNode } from "react";

/** Phone mockups for the tutorial steps. Pure SVG: no assets, works offline. */
const BLUE = "#1d4ed8";
const INK = "#1f2937";
const SOFT = "#e5e7eb";

function Phone({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 200 250" width="100%" style={{ maxWidth: 220 }} role="img" aria-hidden="true">
      <rect x="30" y="4" width="140" height="242" rx="18" fill="#fff" stroke={INK} strokeWidth="4" />
      <rect x="30" y="4" width="140" height="26" rx="18" fill={BLUE} />
      <rect x="30" y="18" width="140" height="12" fill={BLUE} />
      {children}
    </svg>
  );
}

const Btn = ({ y, label, fill = BLUE, color = "#fff", glow = false }: { y: number; label: string; fill?: string; color?: string; glow?: boolean }) => (
  <g>
    {glow && <rect x="42" y={y - 4} width="116" height="34" rx="10" fill="none" stroke="#f59e0b" strokeWidth="3" strokeDasharray="5 3" />}
    <rect x="46" y={y} width="108" height="26" rx="8" fill={fill} stroke={fill === "#fff" ? BLUE : "none"} />
    <text x="100" y={y + 17} textAnchor="middle" fontSize="11" fontWeight="700" fill={color}>{label}</text>
  </g>
);

const Arrow = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path d="M0 0 L0 -20 M-7 -12 L0 -20 L7 -12" stroke="#f59e0b" strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

const Barcode = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <g>
    {Array.from({ length: 22 }, (_, i) => (
      <rect key={i} x={x + (i * w) / 22} y={y} width={i % 3 === 0 ? 3 : 1.6} height={h} fill={INK} />
    ))}
  </g>
);

const Title = ({ t }: { t: string }) => (
  <text x="100" y="22" textAnchor="middle" fontSize="10" fontWeight="700" fill="#fff">{t}</text>
);

export function StepArt({ step }: { step: number }) {
  switch (step) {
    case 0: // join: QR + waiting
      return (
        <Phone>
          <Title t="הצטרפות" />
          <rect x="62" y="50" width="76" height="76" rx="6" fill="#fff" stroke={INK} strokeWidth="3" />
          {[0, 1, 2].map((i) => <rect key={i} x={68 + (i % 2) * 44} y={56 + (i === 2 ? 44 : 0)} width="22" height="22" fill={INK} />)}
          {Array.from({ length: 14 }, (_, i) => <rect key={i} x={96 + (i % 4) * 8} y={92 + Math.floor(i / 4) * 8} width="6" height="6" fill={INK} />)}
          <rect x="52" y="146" width="96" height="20" rx="6" fill={SOFT} /><text x="100" y="160" textAnchor="middle" fontSize="10" fill={INK}>שם</text>
          <rect x="52" y="172" width="96" height="20" rx="6" fill={SOFT} /><text x="100" y="186" textAnchor="middle" fontSize="10" fill={INK}>טלפון</text>
          <Btn y={204} label="ממתין לאישור" glow />
        </Phone>
      );
    case 1: // scan location
      return (
        <Phone>
          <Title t="ספירת מלאי" />
          <Btn y={56} label="סרוק מיקום" glow />
          <rect x="46" y="96" width="108" height="26" rx="6" fill={SOFT} /><text x="100" y="113" textAnchor="middle" fontSize="10" fill={INK}>או הקלד מיקום</text>
          <rect x="52" y="140" width="96" height="86" rx="8" fill="#111" />
          <rect x="68" y="158" width="64" height="50" rx="4" fill="none" stroke="#fff" strokeWidth="2" strokeDasharray="6 3" />
          <rect x="88" y="172" width="24" height="24" fill="#fff" /><rect x="92" y="176" width="6" height="6" fill="#111" /><rect x="102" y="186" width="6" height="6" fill="#111" />
          <Arrow x={100} y={140} />
        </Phone>
      );
    case 2: // scan product
      return (
        <Phone>
          <Title t="ספירת מלאי" />
          <rect x="44" y="42" width="112" height="34" rx="8" fill="#f3f4f6" />
          <text x="100" y="55" textAnchor="middle" fontSize="8" fill="#6b7280">מיקום פעיל</text>
          <text x="100" y="70" textAnchor="middle" fontSize="13" fontWeight="800" fill={INK}>A-12-3</text>
          <Btn y={86} label="סרוק מוצר" glow />
          <rect x="52" y="126" width="96" height="102" rx="8" fill="#111" />
          <rect x="62" y="154" width="76" height="46" rx="4" fill="none" stroke="#10b981" strokeWidth="3" />
          <Barcode x={70} y={162} w={60} h={30} />
          <line x1="58" y1="177" x2="142" y2="177" stroke="#ef4444" strokeWidth="1.5" />
        </Phone>
      );
    case 3: // quantity
      return (
        <Phone>
          <Title t="כמות" />
          <text x="100" y="52" textAnchor="middle" fontSize="10" fontWeight="700" fill={INK}>חלב 3% 1 ליטר</text>
          <rect x="46" y="62" width="50" height="22" rx="6" fill={BLUE} /><text x="71" y="77" textAnchor="middle" fontSize="10" fill="#fff">אריזות</text>
          <rect x="104" y="62" width="50" height="22" rx="6" fill={SOFT} /><text x="129" y="77" textAnchor="middle" fontSize="10" fill={INK}>יחידות</text>
          <rect x="60" y="100" width="80" height="40" rx="8" fill="#fff" stroke={INK} strokeWidth="2" />
          <text x="100" y="128" textAnchor="middle" fontSize="22" fontWeight="800" fill={INK}>6</text>
          <Btn y={160} label="שמור" glow />
          <text x="100" y="212" textAnchor="middle" fontSize="9" fill="#6b7280">אחרי השמירה: מוצר הבא</text>
        </Phone>
      );
    case 4: // finish location
      return (
        <Phone>
          <Title t="ספירת מלאי" />
          <rect x="44" y="42" width="112" height="36" rx="8" fill="#f3f4f6" />
          <text x="150" y="64" textAnchor="end" fontSize="12" fontWeight="800" fill={INK}>A-12-3</text>
          <rect x="48" y="52" width="48" height="18" rx="5" fill="#fff" stroke={BLUE} /><text x="72" y="65" textAnchor="middle" fontSize="8" fontWeight="700" fill={BLUE}>סיים מיקום</text>
          <Arrow x={72} y={92} />
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <rect x="44" y={104 + i * 40} width="112" height="34" rx="8" fill="#fff" stroke={SOFT} strokeWidth="2" />
              <text x="150" y={118 + i * 40} textAnchor="end" fontSize="9" fontWeight="700" fill={INK}>מוצר {i + 1}</text>
              <text x="150" y={131 + i * 40} textAnchor="end" fontSize="8" fill="#6b7280">{6 * (i + 1)} יח'</text>
              <rect x="50" y={112 + i * 40} width="20" height="16" rx="4" fill={SOFT} />
            </g>
          ))}
        </Phone>
      );
    case 5: // unknown barcode
      return (
        <Phone>
          <Title t="ברקוד לא מוכר" />
          <rect x="44" y="44" width="112" height="50" rx="8" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2" />
          <text x="100" y="62" textAnchor="middle" fontSize="18">⚠</text>
          <text x="100" y="84" textAnchor="middle" fontSize="9" fill={INK}>לא נמצא בקטלוג</text>
          <rect x="52" y="108" width="96" height="20" rx="6" fill={SOFT} /><text x="100" y="122" textAnchor="middle" fontSize="9" fill={INK}>כמות: 1</text>
          <Btn y={142} label="📷 צלם ושלח" glow />
          <Btn y={176} label="סרוק שוב" fill="#fff" color={BLUE} />
        </Phone>
      );
    default: // offline
      return (
        <Phone>
          <rect x="30" y="30" width="140" height="18" fill="#d97706" />
          <text x="100" y="43" textAnchor="middle" fontSize="9" fontWeight="700" fill="#fff">אין חיבור - עובד במצב לא מקוון</text>
          <Btn y={66} label="סרוק מוצר" />
          <rect x="44" y="108" width="112" height="34" rx="8" fill="#fff" stroke={SOFT} strokeWidth="2" /><text x="150" y="129" textAnchor="end" fontSize="9" fontWeight="700" fill={INK}>נשמר בטלפון</text>
          <path d="M80 190 h40 M100 172 v36" stroke="none" />
          <g transform="translate(100 196)" fill="none" stroke="#10b981" strokeWidth="4" strokeLinecap="round">
            <path d="M-24 -6 a34 34 0 0 1 48 0" /><path d="M-14 4 a20 20 0 0 1 28 0" /><circle cx="0" cy="14" r="2" fill="#10b981" />
          </g>
          <text x="100" y="228" textAnchor="middle" fontSize="9" fill="#6b7280">חוזר החיבור? נשלח אוטומטית</text>
        </Phone>
      );
  }
}
