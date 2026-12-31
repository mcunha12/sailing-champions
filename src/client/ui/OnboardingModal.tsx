import { useEffect } from 'react';

interface OnboardingModalProps {
  open: boolean;
  nick: string;
  isDesktop: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function OnboardingModal({
  open,
  nick,
  isDesktop,
  onConfirm,
  onCancel
}: OnboardingModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter') {
        e.preventDefault();
        onConfirm();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onConfirm, onCancel]);

  if (!open) return null;

  return (
    <div
      className="sc-modal-backdrop ui-interactive"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="sc-onboarding-modal ui-interactive">
        <div className="sc-onboarding-header">
          <div>
            <h2 id="onboarding-title" className="sc-onboarding-title">
              Bem-vindo, {nick}! Como velejar em 30s
            </h2>
            <p className="sc-onboarding-sub">
              O essencial para sair andando rápido — mesmo que você nunca tenha velejado.
            </p>
          </div>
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

        <div className="sc-onboarding-grid">
          {/* Card 1: Vento e Regra de Ouro */}
          <div className="sc-onboarding-card">
            <div className="sc-onboarding-card-head">
              <span className="sc-onboarding-badge">1</span>
              <h3>Vento e a Regra de Ouro</h3>
            </div>
            <div className="sc-onboarding-wind-row">
              <svg
                className="sc-onboarding-diagram"
                viewBox="0 0 88 88"
                aria-hidden="true"
              >
                {/* Wind arrow from top */}
                <line x1="44" y1="6" x2="44" y2="22" stroke="#53d8ff" strokeWidth="2.4" strokeLinecap="round" />
                <polyline points="39,17 44,23 49,17" fill="none" stroke="#53d8ff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                {/* No-go red wedge */}
                <path d="M44,46 L23,22 A32,32 0 0,1 65,22 Z" fill="rgba(255,95,95,0.22)" stroke="rgba(255,110,110,0.65)" strokeWidth="1.2" strokeDasharray="3 2" />
                {/* Green 45 deg zigzag arrows */}
                <line x1="44" y1="54" x2="20" y2="34" stroke="#4be89c" strokeWidth="2.4" strokeLinecap="round" />
                <line x1="44" y1="54" x2="68" y2="34" stroke="#4be89c" strokeWidth="2.4" strokeLinecap="round" />
                {/* Tiny boat center */}
                <polygon points="44,47 50,62 38,62" fill="#f3f6f8" />
                <text x="44" y="80" textAnchor="middle" fontSize="8.5" fill="#9fc4db" fontWeight="700">ZIGUE-ZAGUE 45°</text>
              </svg>
              <ul>
                <li>
                  A <strong>bandeirola vermelha/branca</strong> ao redor do barco aponta <strong>de onde o vento vem</strong>.
                </li>
                <li>
                  <strong>Nunca aponte direto pro vento</strong> (o barco para!). Para ir contra o vento, suba em <strong>zigue-zague (~45°)</strong>.
                </li>
              </ul>
            </div>
          </div>

          {/* Card 2: Vela e Fitinhas */}
          <div className="sc-onboarding-card">
            <div className="sc-onboarding-card-head">
              <span className="sc-onboarding-badge">2</span>
              <h3>Regule a Vela pelas Fitinhas</h3>
            </div>
            <ul>
              <li>
                Vento pela <strong>frente/lado</strong> → <strong>Cace</strong> (feche a vela).
              </li>
              <li>
                Vento por <strong>trás</strong> → <strong>Folgue</strong> (abra toda a vela).
              </li>
              <li>
                <strong>Fitinhas na vela:</strong> voando paralelas = <strong>velocidade máxima!</strong> Se a de dentro bater, <strong>cace</strong>; se a de fora travar, <strong>folgue</strong>.
              </li>
            </ul>
          </div>

          {/* Card 3: Controles */}
          <div className="sc-onboarding-card">
            <div className="sc-onboarding-card-head">
              <span className="sc-onboarding-badge">3</span>
              <h3>Controles ({isDesktop ? 'Teclado + Mouse' : 'Toque'})</h3>
            </div>
            <ul>
              <li>
                <strong>Leme {isDesktop ? '(← →)' : '(< >)'}:</strong> vira o barco.
              </li>
              <li>
                <strong>Vela {isDesktop ? '(↑ Folgar / ↓ Caçar)' : '(Folgar / Caçar)'}:</strong> abre ou fecha a vela.
              </li>
              <li>
                <strong>Bolina {isDesktop ? '(E sobe / Q desce)' : '(▲ / ▼)'}:</strong> <strong>desça</strong> contra o vento (não derrapa) e <strong>suba</strong> com vento nas costas (mais rápido).
              </li>
              <li>
                <strong>Câmera:</strong> arraste na tela para girar 360° ({isDesktop ? 'scroll' : 'arraste vertical'} para zoom).
              </li>
            </ul>
          </div>

          {/* Card 4: Percurso e Penalidades */}
          <div className="sc-onboarding-card">
            <div className="sc-onboarding-card-head">
              <span className="sc-onboarding-badge">4</span>
              <h3>Circuito e Penalidades (+15s)</h3>
            </div>
            <ul>
              <li>
                <strong>Largada:</strong> só cruze a linha quando o relógio zerar (<strong>00:00</strong>).
              </li>
              <li>
                <strong>Siga a seta no topo:</strong> suba até a <strong>Boia 1</strong> → passe pelo <strong>Gate</strong> → desça até a <strong>Chegada</strong>.
              </li>
              <li>
                <strong>Evite +15s:</strong> não queime a largada, não encoste nas boias e dê passagem a quem vem com o vento pela direita.
              </li>
            </ul>
          </div>
        </div>

        <div className="sc-onboarding-footer">
          <span className="sc-onboarding-tip">
            Dica: a barra no rodapé mostra quantos <strong>%</strong> da velocidade máxima da pernada você está atingindo.
          </span>
          <button
            type="button"
            className="btn btn-primary sc-onboarding-cta ui-interactive"
            onClick={onConfirm}
          >
            Entendi, ir para a sala
          </button>
        </div>
      </div>
    </div>
  );
}
