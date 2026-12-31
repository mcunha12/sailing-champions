import { useEffect, useRef, useState } from 'react';

interface OnboardingModalProps {
  open: boolean;
  nick: string;
  isDesktop: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const TOTAL_SLIDES = 5;

function WindSlideMotion() {
  return (
    <svg className="sc-ob-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <radialGradient id="ob-sea-1" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stopColor="#0f567c" />
          <stop offset="100%" stopColor="#07223a" />
        </radialGradient>
        <marker id="ob-arrow-blue" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,1 L8,5 L0,9 Z" fill="#5fe3ff" />
        </marker>
        <marker id="ob-arrow-green" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,1 L8,5 L0,9 Z" fill="#4ef2a1" />
        </marker>
      </defs>

      <rect width="320" height="200" rx="14" fill="url(#ob-sea-1)" />

      {/* Animated wind streaks from top */}
      <g className="ob-wind-lines" stroke="#5fe3ff" strokeWidth="2" strokeLinecap="round" opacity="0.65">
        <line x1="85" y1="12" x2="85" y2="38" markerEnd="url(#ob-arrow-blue)" />
        <line x1="160" y1="8" x2="160" y2="36" markerEnd="url(#ob-arrow-blue)" />
        <line x1="235" y1="12" x2="235" y2="38" markerEnd="url(#ob-arrow-blue)" />
      </g>
      <text x="160" y="52" textAnchor="middle" fill="#8ceeff" fontSize="10" fontWeight="800" letterSpacing="1">
        VENTO VEM DE CIMA
      </text>

      {/* No-go red wedge */}
      <path
        d="M160,132 L106,62 A86,86 0 0,1 214,62 Z"
        fill="rgba(255, 82, 82, 0.20)"
        stroke="rgba(255, 108, 108, 0.72)"
        strokeWidth="1.5"
        strokeDasharray="5 4"
      />
      <text x="160" y="92" textAnchor="middle" fill="#ff9e9e" fontSize="10" fontWeight="800">
        ZONA MORTA
      </text>
      <text x="160" y="105" textAnchor="middle" fill="#ffb8b8" fontSize="8.5" fontWeight="600">
        (barco para!)
      </text>

      {/* Green 45 deg zigzag paths */}
      <path
        d="M160,168 L104,116 L204,68"
        fill="none"
        stroke="#4ef2a1"
        strokeWidth="2.5"
        strokeDasharray="6 5"
        markerEnd="url(#ob-arrow-green)"
        opacity="0.9"
      />
      <text x="72" y="144" fill="#6ff7b4" fontSize="9.5" fontWeight="800">
        45° ✓
      </text>
      <text x="236" y="102" fill="#6ff7b4" fontSize="9.5" fontWeight="800">
        45° ✓
      </text>

      {/* Orbital rail + red/white windsock */}
      <circle cx="160" cy="138" r="36" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="1.2" strokeDasharray="3 3" />
      <g className="ob-windsock-bob" transform="translate(160, 102)">
        <polygon points="-5,-2 5,-2 3,13 -3,13" fill="#ff4747" />
        <rect x="-4.3" y="2" width="8.6" height="3.2" fill="#ffffff" />
        <rect x="-3.5" y="7.5" width="7" height="2.8" fill="#ffffff" />
      </g>

      {/* Animated zigzagging Optimist boat */}
      <g className="ob-zigzag-boat">
        <path d="M0,-14 L7,-6 L6,12 L-6,12 L-7,-6 Z" fill="#f4f8fc" stroke="#2d74b3" strokeWidth="1.6" />
        <line x1="0" y1="-5" x2="7" y2="10" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
      </g>
    </svg>
  );
}

function SailTelltalesMotion() {
  return (
    <svg className="sc-ob-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <radialGradient id="ob-sea-2" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stopColor="#0f567c" />
          <stop offset="100%" stopColor="#07223a" />
        </radialGradient>
      </defs>

      <rect width="320" height="200" rx="14" fill="url(#ob-sea-2)" />

      {/* Three visual states side-by-side with animated highlight sweep */}
      {/* State 1: Over-eased / Luffing */}
      <g transform="translate(12, 16)">
        <rect width="90" height="168" rx="10" fill="rgba(255,255,255,0.05)" stroke="rgba(255,180,84,0.35)" />
        <text x="45" y="20" textAnchor="middle" fill="#ffc978" fontSize="9.5" fontWeight="800">FOLGADA</text>
        {/* Sail fluttering */}
        <path className="ob-sail-luff" d="M36,42 Q50,74 36,112" fill="none" stroke="#f0f6fb" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="36" cy="42" r="3" fill="#9bc0d9" />
        {/* Inner telltale fluttering wildly */}
        <path className="ob-tt-luff" d="M39,68 Q27,62 22,74" fill="none" stroke="#ff5e5e" strokeWidth="2.4" strokeLinecap="round" />
        <path d="M44,86 L58,92" fill="none" stroke="#4ef2a1" strokeWidth="2.4" strokeLinecap="round" />
        <rect x="14" y="130" width="62" height="6" rx="3" fill="rgba(255,255,255,0.14)" />
        <rect x="14" y="130" width="20" height="6" rx="3" fill="#ffb347" />
        <text x="45" y="153" textAnchor="middle" fill="#ffd9a0" fontSize="9" fontWeight="700">→ Cace!</text>
      </g>

      {/* State 2: SWEET SPOT (highlighted) */}
      <g transform="translate(115, 10)">
        <rect className="ob-sweet-glow" width="90" height="180" rx="11" fill="rgba(78,242,161,0.11)" stroke="#4ef2a1" strokeWidth="1.8" />
        <text x="45" y="22" textAnchor="middle" fill="#63ffae" fontSize="10" fontWeight="800">IDEAL 100%</text>
        {/* Clean curved sail */}
        <path d="M34,44 Q52,78 44,116" fill="none" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" />
        <circle cx="34" cy="44" r="3.2" fill="#9bc0d9" />
        {/* Both telltales streaming parallel */}
        <g className="ob-tt-stream">
          <line x1="42" y1="68" x2="62" y2="75" stroke="#ff5e5e" strokeWidth="2.6" strokeLinecap="round" />
          <line x1="46" y1="86" x2="66" y2="93" stroke="#4ef2a1" strokeWidth="2.6" strokeLinecap="round" />
        </g>
        <rect x="14" y="134" width="62" height="7" rx="3.5" fill="rgba(255,255,255,0.16)" />
        <rect className="ob-bar-full" x="14" y="134" width="62" height="7" rx="3.5" fill="#4ef2a1" />
        <text x="45" y="158" textAnchor="middle" fill="#b7ffda" fontSize="9" fontWeight="800">Fitinhas paralelas</text>
      </g>

      {/* State 3: Over-sheeted / Stalled */}
      <g transform="translate(218, 16)">
        <rect width="90" height="168" rx="10" fill="rgba(255,255,255,0.05)" stroke="rgba(255,112,112,0.35)" />
        <text x="45" y="20" textAnchor="middle" fill="#ff9696" fontSize="9.5" fontWeight="800">CAÇADA+</text>
        {/* Tight sail */}
        <path d="M44,42 Q47,76 44,112" fill="none" stroke="#f0f6fb" strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="44" cy="42" r="3" fill="#9bc0d9" />
        {/* Outer telltale stalled/drooping */}
        <line x1="42" y1="68" x2="54" y2="73" stroke="#ff5e5e" strokeWidth="2.4" strokeLinecap="round" />
        <path className="ob-tt-stall" d="M47,86 Q56,94 50,104" fill="none" stroke="#4ef2a1" strokeWidth="2.4" strokeLinecap="round" />
        <rect x="14" y="130" width="62" height="6" rx="3" fill="rgba(255,255,255,0.14)" />
        <rect x="14" y="130" width="24" height="6" rx="3" fill="#ff6b6b" />
        <text x="45" y="153" textAnchor="middle" fill="#ffb8b8" fontSize="9" fontWeight="700">→ Folgue!</text>
      </g>
    </svg>
  );
}

function DaggerboardSlideMotion() {
  return (
    <svg className="sc-ob-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <linearGradient id="ob-sky-3" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#14446b" />
          <stop offset="56%" stopColor="#0f4e73" />
          <stop offset="56%" stopColor="#08304d" />
          <stop offset="100%" stopColor="#051c2e" />
        </linearGradient>
      </defs>

      <rect width="320" height="200" rx="14" fill="url(#ob-sky-3)" />
      {/* Waterline */}
      <line x1="0" y1="112" x2="320" y2="112" stroke="#5ce1ff" strokeWidth="1.5" strokeDasharray="6 4" opacity="0.7" />

      {/* Left panel: Upwind = Daggerboard DOWN */}
      <g transform="translate(14, 14)">
        <text x="66" y="14" textAnchor="middle" fill="#7beeff" fontSize="10" fontWeight="800">CONTRA O VENTO</text>
        {/* Hull side view */}
        <path d="M22,82 L112,82 L106,104 L28,104 Z" fill="#f3f7fb" stroke="#2d74b3" strokeWidth="1.6" />
        <line x1="88" y1="26" x2="88" y2="82" stroke="#9ec0d8" strokeWidth="2.5" />
        {/* Daggerboard sliding DOWN */}
        <rect className="ob-dagger-down" x="62" y="74" width="12" height="72" rx="3" fill="#ff9f43" stroke="#fff3e0" strokeWidth="1.2" />
        {/* 4 green LEDs */}
        <g transform="translate(46, 158)">
          <circle cx="0" cy="0" r="3.5" fill="#4ef2a1" />
          <circle cx="12" cy="0" r="3.5" fill="#4ef2a1" />
          <circle cx="24" cy="0" r="3.5" fill="#4ef2a1" />
          <circle cx="36" cy="0" r="3.5" fill="#4ef2a1" />
        </g>
        <text x="66" y="176" textAnchor="middle" fill="#b7ffda" fontSize="9.5" fontWeight="700">Bolina descida</text>
      </g>

      <line x1="160" y1="20" x2="160" y2="180" stroke="rgba(255,255,255,0.14)" strokeWidth="1" />

      {/* Right panel: Downwind = Daggerboard UP */}
      <g transform="translate(174, 14)">
        <text x="66" y="14" textAnchor="middle" fill="#ffd27d" fontSize="10" fontWeight="800">VENTO NAS COSTAS</text>
        {/* Speed lines */}
        <g className="ob-speed-streaks" stroke="#63f0b0" strokeWidth="1.8" strokeLinecap="round" opacity="0.75">
          <line x1="4" y1="90" x2="18" y2="90" />
          <line x1="0" y1="98" x2="16" y2="98" />
        </g>
        {/* Hull side view */}
        <path d="M22,82 L112,82 L106,104 L28,104 Z" fill="#f3f7fb" stroke="#2d74b3" strokeWidth="1.6" />
        <line x1="88" y1="26" x2="88" y2="82" stroke="#9ec0d8" strokeWidth="2.5" />
        {/* Daggerboard raised UP */}
        <rect className="ob-dagger-up" x="62" y="42" width="12" height="58" rx="3" fill="#ff9f43" stroke="#fff3e0" strokeWidth="1.2" />
        {/* 0/1 green LEDs */}
        <g transform="translate(46, 158)">
          <circle cx="0" cy="0" r="3.5" fill="rgba(255,255,255,0.22)" />
          <circle cx="12" cy="0" r="3.5" fill="rgba(255,255,255,0.22)" />
          <circle cx="24" cy="0" r="3.5" fill="rgba(255,255,255,0.22)" />
          <circle cx="36" cy="0" r="3.5" fill="rgba(255,255,255,0.22)" />
        </g>
        <text x="66" y="176" textAnchor="middle" fill="#ffe1a8" fontSize="9.5" fontWeight="700">Bolina subida (+vel.)</text>
      </g>
    </svg>
  );
}

function ControlsSlideMotion({ isDesktop }: { isDesktop: boolean }) {
  return (
    <svg className="sc-ob-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <linearGradient id="ob-hud-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1b6f9c" />
          <stop offset="48%" stopColor="#12557d" />
          <stop offset="100%" stopColor="#092c46" />
        </linearGradient>
      </defs>

      <rect width="320" height="200" rx="14" fill="url(#ob-hud-bg)" />

      {/* Center 360 camera drag motion */}
      <g transform="translate(160, 74)">
        <ellipse cx="0" cy="0" rx="52" ry="20" fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth="1.5" strokeDasharray="4 4" />
        <g className="ob-cam-drag">
          <circle cx="0" cy="0" r="9" fill="rgba(255,255,255,0.22)" stroke="#ffffff" strokeWidth="1.8" />
          <circle cx="0" cy="0" r="3" fill="#ffffff" />
        </g>
        <text x="0" y="36" textAnchor="middle" fill="#dcf4ff" fontSize="9.5" fontWeight="800">
          {isDesktop ? 'Arraste = Câmera 360° · Scroll = Zoom' : 'Arraste = Câmera 360° · Vertical = Zoom'}
        </text>
      </g>

      {/* Bottom-left Steer buttons */}
      <g transform="translate(14, 136)">
        <rect className="ob-btn-pulse-1" x="0" y="8" width="38" height="36" rx="10" fill="rgba(8,22,38,0.82)" stroke="#62d7ff" strokeWidth="1.5" />
        <text x="19" y="31" textAnchor="middle" fill="#ffffff" fontSize="15" fontWeight="800">←</text>
        <rect className="ob-btn-pulse-2" x="44" y="8" width="38" height="36" rx="10" fill="rgba(8,22,38,0.82)" stroke="#62d7ff" strokeWidth="1.5" />
        <text x="63" y="31" textAnchor="middle" fill="#ffffff" fontSize="15" fontWeight="800">→</text>
        <text x="41" y="57" textAnchor="middle" fill="#bfe8ff" fontSize="9" fontWeight="800">LEME</text>
      </g>

      {/* Bottom-center Speed gauge */}
      <g transform="translate(110, 146)">
        <rect width="100" height="34" rx="10" fill="rgba(8,22,38,0.82)" stroke="rgba(255,255,255,0.2)" />
        <text x="12" y="16" fill="#ffffff" fontSize="11" fontWeight="800">3.4</text>
        <text x="33" y="16" fill="#6ee7ff" fontSize="8" fontWeight="700">KN</text>
        <text x="88" y="16" textAnchor="end" fill="#63ffae" fontSize="9.5" fontWeight="800">96%</text>
        <rect x="10" y="22" width="80" height="5" rx="2.5" fill="rgba(255,255,255,0.16)" />
        <rect className="ob-bar-full" x="10" y="22" width="76" height="5" rx="2.5" fill="#4ef2a1" />
      </g>

      {/* Bottom-right Dagger + Sail buttons */}
      <g transform="translate(220, 124)">
        <rect x="0" y="0" width="42" height="24" rx="7" fill="rgba(8,22,38,0.82)" stroke="rgba(255,255,255,0.24)" />
        <text x="21" y="15" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="800">{isDesktop ? '▲ E' : 'Bolina ▲'}</text>
        <rect x="0" y="28" width="42" height="24" rx="7" fill="rgba(8,22,38,0.82)" stroke="rgba(255,255,255,0.24)" />
        <text x="21" y="43" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="800">{isDesktop ? '▼ Q' : 'Bolina ▼'}</text>

        <rect className="ob-btn-pulse-2" x="46" y="0" width="42" height="24" rx="7" fill="rgba(8,22,38,0.82)" stroke="#ff9a52" strokeWidth="1.4" />
        <text x="67" y="15" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="800">{isDesktop ? '↑ Folg.' : 'Folgar'}</text>
        <rect className="ob-btn-pulse-1" x="46" y="28" width="42" height="24" rx="7" fill="rgba(8,22,38,0.82)" stroke="#ff9a52" strokeWidth="1.4" />
        <text x="67" y="43" textAnchor="middle" fill="#ffffff" fontSize="8" fontWeight="800">{isDesktop ? '↓ Caç.' : 'Caçar'}</text>
        <text x="44" y="67" textAnchor="middle" fill="#bfe8ff" fontSize="9" fontWeight="800">BOLINA · VELA</text>
      </g>
    </svg>
  );
}

function CourseSlideMotion() {
  return (
    <svg className="sc-ob-svg" viewBox="0 0 320 200" aria-hidden="true">
      <defs>
        <radialGradient id="ob-sea-5" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stopColor="#0f567c" />
          <stop offset="100%" stopColor="#07223a" />
        </radialGradient>
      </defs>

      <rect width="320" height="200" rx="14" fill="url(#ob-sea-5)" />

      {/* Start line */}
      <line x1="46" y1="164" x2="112" y2="164" stroke="#ffffff" strokeWidth="2" strokeDasharray="4 3" />
      <circle cx="46" cy="164" r="4" fill="#ff9f43" />
      <circle cx="112" cy="164" r="4" fill="#ff9f43" />
      <text x="79" y="182" textAnchor="middle" fill="#ffe1b0" fontSize="9" fontWeight="800">LARGADA (00:00)</text>

      {/* Course route path */}
      <path
        id="ob-course-path"
        d="M79,164 L54,126 L102,88 L74,40 C74,24 100,24 114,38 L236,52 C254,54 256,74 242,84 L236,164"
        fill="none"
        stroke="#4ef2a1"
        strokeWidth="2.4"
        strokeDasharray="6 4"
        opacity="0.88"
      />

      {/* Boia 1 */}
      <circle cx="88" cy="44" r="6.5" fill="#ffd93d" stroke="#ffffff" strokeWidth="1.5" />
      <text x="88" y="22" textAnchor="middle" fill="#ffe878" fontSize="9.5" fontWeight="800">1. BOIA 1 ↺</text>

      {/* Gate (2 buoys) */}
      <circle cx="242" cy="44" r="5.5" fill="#ffd93d" stroke="#ffffff" strokeWidth="1.4" />
      <circle cx="242" cy="74" r="5.5" fill="#ffd93d" stroke="#ffffff" strokeWidth="1.4" />
      <line x1="242" y1="49" x2="242" y2="69" stroke="rgba(255,255,255,0.45)" strokeWidth="1.4" strokeDasharray="3 3" />
      <text x="275" y="62" textAnchor="middle" fill="#ffe878" fontSize="9.5" fontWeight="800">2. GATE</text>

      {/* Finish line */}
      <line x1="204" y1="164" x2="268" y2="164" stroke="#63ffae" strokeWidth="2.4" />
      <circle cx="204" cy="164" r="4" fill="#63ffae" />
      <circle cx="268" cy="164" r="4" fill="#63ffae" />
      <text x="236" y="182" textAnchor="middle" fill="#b7ffda" fontSize="9" fontWeight="800">3. CHEGADA</text>

      {/* Animated dot sailing the full course */}
      <circle r="5.5" fill="#ffffff" stroke="#ff6b2b" strokeWidth="2.2">
        <animateMotion dur="7s" repeatCount="indefinite" path="M79,164 L54,126 L102,88 L74,40 C74,24 100,24 114,38 L236,52 C254,54 256,74 242,84 L236,164" />
      </circle>
    </svg>
  );
}

export function OnboardingModal({
  open,
  nick,
  isDesktop,
  onConfirm,
  onCancel
}: OnboardingModalProps) {
  const [slide, setSlide] = useState(0);
  const swipeStartX = useRef<number | null>(null);

  useEffect(() => {
    if (open) setSlide(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      } else if (e.key === 'ArrowRight') {
        setSlide((s) => Math.min(TOTAL_SLIDES - 1, s + 1));
      } else if (e.key === 'ArrowLeft') {
        setSlide((s) => Math.max(0, s - 1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (slide < TOTAL_SLIDES - 1) {
          setSlide((s) => s + 1);
        } else {
          onConfirm();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, slide, onConfirm, onCancel]);

  if (!open) return null;

  const isLast = slide === TOTAL_SLIDES - 1;

  const slides = [
    {
      tag: 'Vento',
      title: 'A Regra de Ouro do Vento',
      bullets: [
        <>A <strong>bandeirola vermelha/branca</strong> ao redor do barco aponta <strong>de onde o vento vem</strong>.</>,
        <><strong>Nunca aponte direto pro vento</strong> (zona morta) — o barco para!</>,
        <>Para subir contra o vento, navegue em <strong>zigue-zague (~45°)</strong>.</>
      ],
      visual: <WindSlideMotion />
    },
    {
      tag: 'Vela',
      title: 'Regule a Vela pelas Fitinhas',
      bullets: [
        <>Vento de <strong>frente ou lado</strong> → <strong>Cace</strong> (feche a vela). Vento por <strong>trás</strong> → <strong>Folgue</strong> toda.</>,
        <><strong>Fitinhas paralelas</strong> = velocidade máxima (100%).</>,
        <>Fitinha de dentro batendo? <strong>Cace</strong>. A de fora travou? <strong>Folgue</strong>.</>
      ],
      visual: <SailTelltalesMotion />
    },
    {
      tag: 'Bolina',
      title: 'Suba ou Desça a Bolina',
      bullets: [
        <><strong>Contra o vento:</strong> deixe a bolina <strong>descida</strong> (4 LEDs verdes) para o barco não derrapar de lado.</>,
        <><strong>Vento nas costas (popa):</strong> <strong>suba</strong> a bolina para diminuir o arrasto e ganhar velocidade.</>
      ],
      visual: <DaggerboardSlideMotion />
    },
    {
      tag: 'Controles',
      title: isDesktop ? 'Controles (Teclado e Mouse)' : 'Controles no Toque',
      bullets: [
        <><strong>Leme {isDesktop ? '(← →)' : '(< >)'}:</strong> vira o barco.</>,
        <><strong>Vela {isDesktop ? '(↑ Folgar / ↓ Caçar)' : '(Folgar / Caçar)'}</strong> e <strong>Bolina {isDesktop ? '(E / Q)' : '(▲ / ▼)'}</strong>.</>,
        <><strong>Câmera 360°:</strong> arraste na água ({isDesktop ? 'scroll' : 'arraste vertical'} para zoom).</>
      ],
      visual: <ControlsSlideMotion isDesktop={isDesktop} />
    },
    {
      tag: 'Regata',
      title: 'Circuito e Penalidades (+15s)',
      bullets: [
        <><strong>Largada:</strong> só cruze a linha quando o relógio zerar (<strong>00:00</strong>).</>,
        <>Siga a seta no topo: <strong>Boia 1 → Gate → Chegada</strong>.</>,
        <><strong>Evite +15s:</strong> não queime a largada, não encoste nas boias e dê passagem a quem vem com vento pela direita.</>
      ],
      visual: <CourseSlideMotion />
    }
  ];

  const current = slides[slide]!;

  return (
    <div
      className="sc-modal-backdrop ui-interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div
        className="sc-onboarding-modal ui-interactive"
        onPointerDown={(e) => {
          swipeStartX.current = e.clientX;
        }}
        onPointerUp={(e) => {
          if (swipeStartX.current === null) return;
          const dx = e.clientX - swipeStartX.current;
          swipeStartX.current = null;
          if (dx < -48 && slide < TOTAL_SLIDES - 1) setSlide((s) => s + 1);
          else if (dx > 48 && slide > 0) setSlide((s) => s - 1);
        }}
      >
        <div className="sc-onboarding-header">
          <div className="sc-onboarding-head-left">
            <span className="sc-onboarding-step-pill tabular">
              {slide + 1} / {TOTAL_SLIDES} · {current.tag}
            </span>
            <h2 id="onboarding-title" className="sc-onboarding-title">
              Bem-vindo, {nick}!
            </h2>
          </div>

          <div className="sc-onboarding-head-actions">
            {!isLast && (
              <button
                type="button"
                className="sc-onboarding-skip ui-interactive"
                onClick={onConfirm}
              >
                Pular
              </button>
            )}
            <button
              type="button"
              className="sc-modal-close ui-interactive"
              onClick={onCancel}
              aria-label="Voltar"
              title="Voltar"
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
        </div>

        <div className="sc-onboarding-stage">
          <div className="sc-onboarding-visual">{current.visual}</div>

          <div className="sc-onboarding-copy">
            <h3 className="sc-onboarding-slide-title">{current.title}</h3>
            <ul className="sc-onboarding-bullets">
              {current.bullets.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="sc-onboarding-footer">
          <button
            type="button"
            className="btn btn-secondary sc-onboarding-nav ui-interactive"
            onClick={() => setSlide((s) => Math.max(0, s - 1))}
            disabled={slide === 0}
          >
            Anterior
          </button>

          <div className="sc-onboarding-dots" role="tablist" aria-label="Passos do tutorial">
            {slides.map((s, idx) => (
              <button
                key={s.tag}
                type="button"
                role="tab"
                aria-selected={idx === slide}
                aria-label={`Passo ${idx + 1}: ${s.tag}`}
                className={`sc-onboarding-dot ui-interactive${idx === slide ? ' is-active' : ''}`}
                onClick={() => setSlide(idx)}
              />
            ))}
          </div>

          {isLast ? (
            <button
              type="button"
              className="btn btn-primary sc-onboarding-cta ui-interactive"
              onClick={onConfirm}
            >
              Entendi, ir para a sala
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary sc-onboarding-nav ui-interactive"
              onClick={() => setSlide((s) => Math.min(TOTAL_SLIDES - 1, s + 1))}
            >
              Próximo →
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
