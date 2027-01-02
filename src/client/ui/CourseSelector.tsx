import { COURSE_LIST } from '../../shared/course.ts';
import type { CourseId } from '../../shared/protocol.ts';

interface CourseSelectorProps {
  value: CourseId;
  onChange?: (courseId: CourseId) => void;
  readOnly?: boolean;
  compact?: boolean;
}

function CourseMiniMap({ courseId }: { courseId: CourseId }) {
  return (
    <svg
      className="sc-course-map"
      viewBox="0 0 360 154"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="cm-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#092742" />
          <stop offset="100%" stopColor="#051729" />
        </linearGradient>
        <pattern id="cm-grid" width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(125,214,255,0.06)" strokeWidth="1" />
        </pattern>
      </defs>

      <rect width="360" height="154" rx="10" fill="url(#cm-bg)" />
      <rect width="360" height="154" rx="10" fill="url(#cm-grid)" />

      {/* Clean wind badge pinned to top-left corner, clear of all buoys */}
      <g transform="translate(12, 10)">
        <rect width="68" height="22" rx="6" fill="rgba(8, 22, 38, 0.82)" stroke="rgba(98, 227, 255, 0.35)" />
        <line x1="13" y1="5" x2="13" y2="17" stroke="#62e3ff" strokeWidth="1.8" strokeLinecap="round" />
        <polyline points="9.5,13.5 13,17.5 16.5,13.5" fill="none" stroke="#62e3ff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <text x="24" y="14.5" fill="#9beeff" fontSize="9.5" fontWeight="800" letterSpacing="0.5">VENTO</text>
      </g>

      {courseId === 'curto' && (
        <g>
          {/* Shared Start / Finish line centered cleanly */}
          <line x1="126" y1="126" x2="234" y2="126" stroke="#ff9e3b" strokeWidth="3" strokeDasharray="6 4" />
          <circle cx="126" cy="126" r="5" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <circle cx="234" cy="126" r="5" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <text x="180" y="144" textAnchor="middle" fill="#ffd8a8" fontSize="10" fontWeight="800" letterSpacing="0.6">
            LARGADA / CHEGADA
          </text>

          {/* Upwind beat -> CCW rounding around Boia 1 -> straight downwind finish */}
          <path
            d="M180,124 L222,90 L166,62 L198,28 C198,14 162,14 162,32 L174,124"
            fill="none"
            stroke="#52f2a8"
            strokeWidth="2.6"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />

          {/* Boia 1 with CCW indicator */}
          <circle cx="180" cy="30" r="6.5" fill="#f25b14" stroke="#ffffff" strokeWidth="1.6" />
          <text x="206" y="34" fill="#62e3ff" fontSize="11.5" fontWeight="800">↺ Boia 1</text>
        </g>
      )}

      {courseId === 'medio' && (
        <g>
          {/* Start line bottom-left */}
          <line x1="44" y1="126" x2="126" y2="126" stroke="#ff9e3b" strokeWidth="3" strokeDasharray="6 4" />
          <circle cx="44" cy="126" r="4.8" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <circle cx="126" cy="126" r="4.8" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <text x="85" y="144" textAnchor="middle" fill="#ffd8a8" fontSize="10" fontWeight="800" letterSpacing="0.5">
            LARGADA
          </text>

          {/* Finish line bottom-right */}
          <line x1="234" y1="126" x2="316" y2="126" stroke="#52f2a8" strokeWidth="3" />
          <circle cx="234" cy="126" r="4.8" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <circle cx="316" cy="126" r="4.8" fill="#f2b714" stroke="#ffffff" strokeWidth="1.4" />
          <text x="275" y="144" textAnchor="middle" fill="#9ff7c8" fontSize="10" fontWeight="800" letterSpacing="0.5">
            CHEGADA
          </text>

          {/* Upwind -> CW Boia 1 -> Reach -> CW Boia 2 -> Downwind Finish */}
          <path
            d="M85,124 L62,88 L112,62 L78,30 C78,14 106,14 116,28 L272,42 C292,44 294,64 280,74 L275,124"
            fill="none"
            stroke="#52f2a8"
            strokeWidth="2.6"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />

          {/* Boia 1 */}
          <circle cx="96" cy="30" r="6.5" fill="#f25b14" stroke="#ffffff" strokeWidth="1.6" />
          <text x="122" y="24" fill="#ffb05c" fontSize="11" fontWeight="800">↻ Boia 1</text>

          {/* Boia 2 */}
          <circle cx="272" cy="52" r="6.5" fill="#f25b14" stroke="#ffffff" strokeWidth="1.6" />
          <text x="304" y="42" textAnchor="middle" fill="#ffb05c" fontSize="11" fontWeight="800">↻ Boia 2</text>
        </g>
      )}

      {courseId === 'longo' && (
        <g>
          {/* Start line bottom-left */}
          <line x1="36" y1="126" x2="112" y2="126" stroke="#ff9e3b" strokeWidth="3" strokeDasharray="6 4" />
          <circle cx="36" cy="126" r="4.5" fill="#f2b714" stroke="#ffffff" strokeWidth="1.3" />
          <circle cx="112" cy="126" r="4.5" fill="#f2b714" stroke="#ffffff" strokeWidth="1.3" />
          <text x="74" y="144" textAnchor="middle" fill="#ffd8a8" fontSize="9.5" fontWeight="800">LARGADA</text>

          {/* Gate bottom-right (2 buoys) */}
          <circle cx="226" cy="122" r="5" fill="#f25b14" stroke="#ffffff" strokeWidth="1.4" />
          <circle cx="294" cy="122" r="5" fill="#f25b14" stroke="#ffffff" strokeWidth="1.4" />
          <text x="260" y="144" textAnchor="middle" fill="#62e3ff" fontSize="9.5" fontWeight="800">GATE ↻ / ↺</text>

          {/* Upwind Finish line mid-right */}
          <line x1="224" y1="68" x2="296" y2="68" stroke="#52f2a8" strokeWidth="3" />
          <circle cx="224" cy="68" r="4.2" fill="#f2b714" stroke="#ffffff" strokeWidth="1.3" />
          <circle cx="296" cy="68" r="4.2" fill="#f2b714" stroke="#ffffff" strokeWidth="1.3" />
          <text x="328" y="72" textAnchor="middle" fill="#9ff7c8" fontSize="9.5" fontWeight="800">CHEGADA</text>

          {/* Full Longo route */}
          <path
            d="M74,124 L54,90 L102,62 L74,28 C74,14 102,14 112,26 L260,28 C280,30 282,46 272,58 L260,126 C256,138 214,136 214,118 L256,68"
            fill="none"
            stroke="#52f2a8"
            strokeWidth="2.4"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />

          {/* Boia 1 */}
          <circle cx="92" cy="28" r="6" fill="#f25b14" stroke="#ffffff" strokeWidth="1.5" />
          <text x="118" y="21" fill="#ffb05c" fontSize="10.5" fontWeight="800">↻ Boia 1</text>

          {/* Boia 2 */}
          <circle cx="262" cy="36" r="6" fill="#f25b14" stroke="#ffffff" strokeWidth="1.5" />
          <text x="308" y="34" textAnchor="middle" fill="#ffb05c" fontSize="10.5" fontWeight="800">↻ Boia 2</text>
        </g>
      )}
    </svg>
  );
}

export function CourseSelector({ value, onChange, readOnly = false, compact = false }: CourseSelectorProps) {
  return (
    <div className={`sc-course-selector${compact ? ' is-compact' : ''}`}>
      <div className="sc-course-head">
        <span className="entry-label">Percurso</span>
      </div>

      {!readOnly && onChange && (
        <div className="sc-course-tabs" role="radiogroup" aria-label="Escolha o percurso">
          {COURSE_LIST.map((c) => {
            const active = c.id === value;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`sc-course-tab${active ? ' is-active' : ''}`}
                onClick={() => onChange(c.id)}
              >
                {c.name}
              </button>
            );
          })}
        </div>
      )}

      <CourseMiniMap courseId={value} />
    </div>
  );
}
