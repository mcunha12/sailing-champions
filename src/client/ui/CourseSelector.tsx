import { COURSE_LIST, getCourseDefinition } from '../../shared/course.ts';
import type { CourseId } from '../../shared/protocol.ts';

interface CourseSelectorProps {
  value: CourseId;
  onChange?: (courseId: CourseId) => void;
  readOnly?: boolean;
  compact?: boolean;
}

function CourseMiniMap({ courseId }: { courseId: CourseId }) {
  return (
    <svg className="sc-course-map" viewBox="0 0 220 112" aria-hidden="true">
      <rect width="220" height="112" rx="9" fill="rgba(5, 19, 34, 0.72)" />

      {/* Wind indicator top-left */}
      <g opacity="0.82">
        <line x1="18" y1="10" x2="18" y2="26" stroke="#62e3ff" strokeWidth="1.8" strokeLinecap="round" />
        <polyline points="14,22 18,27 22,22" fill="none" stroke="#62e3ff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <text x="27" y="21" fill="#8ceeff" fontSize="8" fontWeight="800">VENTO</text>
      </g>

      {courseId === 'curto' && (
        <g>
          {/* Start & finish lines */}
          <line x1="86" y1="90" x2="134" y2="90" stroke="#ff9e3b" strokeWidth="2.2" strokeDasharray="4 2" />
          <line x1="86" y1="98" x2="134" y2="98" stroke="#4ef2a1" strokeWidth="2.2" />
          {/* Upwind zigzag -> CCW around Boia 1 -> Downwind finish */}
          <path
            d="M110,90 L132,64 L106,42 L122,20 C122,12 98,12 98,24 L104,98"
            fill="none"
            stroke="#5ce8a8"
            strokeWidth="2"
            strokeDasharray="4 3"
          />
          <circle cx="110" cy="24" r="5" fill="#f25b14" stroke="#fff" strokeWidth="1.2" />
          <text x="128" y="24" fill="#62e3ff" fontSize="9" fontWeight="800">↺ Boia 1</text>
          <text x="176" y="96" textAnchor="middle" fill="#a8c9de" fontSize="7.5" fontWeight="700">LARGADA / CHEGADA</text>
        </g>
      )}

      {courseId === 'medio' && (
        <g>
          {/* Start line left */}
          <line x1="34" y1="92" x2="78" y2="92" stroke="#ff9e3b" strokeWidth="2.2" strokeDasharray="4 2" />
          {/* Finish line right */}
          <line x1="142" y1="96" x2="186" y2="96" stroke="#4ef2a1" strokeWidth="2.2" />
          {/* Upwind -> CW Boia 1 -> Reach -> CW Boia 2 -> Downwind Finish */}
          <path
            d="M56,92 L42,64 L70,42 L48,22 C48,13 68,13 74,22 L162,30 C174,31 174,44 166,50 L164,96"
            fill="none"
            stroke="#5ce8a8"
            strokeWidth="2"
            strokeDasharray="4 3"
          />
          <circle cx="56" cy="24" r="4.8" fill="#f25b14" stroke="#fff" strokeWidth="1.2" />
          <text x="82" y="18" fill="#ffad5c" fontSize="8.5" fontWeight="800">↻ Boia 1</text>
          <circle cx="162" cy="36" r="4.8" fill="#f25b14" stroke="#fff" strokeWidth="1.2" />
          <text x="188" y="34" textAnchor="middle" fill="#ffad5c" fontSize="8.5" fontWeight="800">↻ Boia 2</text>
          <text x="56" y="105" textAnchor="middle" fill="#ffd5a6" fontSize="7.5" fontWeight="700">LARGADA</text>
          <text x="164" y="107" textAnchor="middle" fill="#9ff7c8" fontSize="7.5" fontWeight="700">CHEGADA</text>
        </g>
      )}

      {courseId === 'longo' && (
        <g>
          {/* Start line left */}
          <line x1="30" y1="92" x2="72" y2="92" stroke="#ff9e3b" strokeWidth="2.2" strokeDasharray="4 2" />
          {/* Gate buoys bottom-right */}
          <circle cx="142" cy="92" r="4" fill="#f25b14" stroke="#fff" strokeWidth="1.1" />
          <circle cx="182" cy="92" r="4" fill="#f25b14" stroke="#fff" strokeWidth="1.1" />
          {/* Upwind Finish line mid-right */}
          <line x1="142" y1="48" x2="182" y2="48" stroke="#4ef2a1" strokeWidth="2.2" />
          {/* Upwind -> CW Boia 1 -> Reach -> CW Boia 2 -> Downwind -> Gate -> Upwind Finish */}
          <path
            d="M51,92 L38,62 L64,42 L45,22 C45,13 64,13 70,22 L158,24 C172,25 174,36 168,46 L162,96 C158,105 135,103 135,90 L160,48"
            fill="none"
            stroke="#5ce8a8"
            strokeWidth="1.9"
            strokeDasharray="4 3"
          />
          <circle cx="52" cy="24" r="4.5" fill="#f25b14" stroke="#fff" strokeWidth="1.1" />
          <text x="76" y="17" fill="#ffad5c" fontSize="8" fontWeight="800">↻ B1</text>
          <circle cx="162" cy="28" r="4.5" fill="#f25b14" stroke="#fff" strokeWidth="1.1" />
          <text x="190" y="28" textAnchor="middle" fill="#ffad5c" fontSize="8" fontWeight="800">↻ B2</text>
          <text x="200" y="51" textAnchor="middle" fill="#9ff7c8" fontSize="7.5" fontWeight="800">CHEG.</text>
          <text x="162" y="108" textAnchor="middle" fill="#62e3ff" fontSize="7.5" fontWeight="800">GATE ↻ / ↺</text>
          <text x="51" y="105" textAnchor="middle" fill="#ffd5a6" fontSize="7.5" fontWeight="700">LARGADA</text>
        </g>
      )}
    </svg>
  );
}

export function CourseSelector({ value, onChange, readOnly = false, compact = false }: CourseSelectorProps) {
  const def = getCourseDefinition(value);

  return (
    <div className={`sc-course-selector${compact ? ' is-compact' : ''}`}>
      <div className="sc-course-head">
        <span className="entry-label">Percurso</span>
        <span className="sc-course-subtitle">{def.subtitle}</span>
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
