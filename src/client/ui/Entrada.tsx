import { useRef, useState, type FormEvent } from 'react';
import type { PublicRoomSummary } from '../../shared/protocol.ts';
import { getCourseDefinition } from '../../shared/course.ts';
import { HULL_COLOR_PRESETS, type BoatCustomizationPrefs } from '../settings.ts';

export interface PromoBannerConfig {
  imageUrl: string;
  href: string;
  alt?: string;
}

interface EntradaProps {
  initialCode: string;
  errorCode: string | null;
  errorMessage: string | null;
  publicRooms: PublicRoomSummary[];
  pingMs: number | null;
  loadingRooms: boolean;
  boatCustom: BoatCustomizationPrefs;
  promoBanner?: PromoBannerConfig | null;
  onChangeBoatCustom: (next: BoatCustomizationPrefs) => void;
  onRefreshRooms: () => void;
  onCreateRoom: (nick: string) => void;
  onJoinRoom: (nick: string, code: string) => void;
  onClearError: () => void;
}

function readEnvPromoBanner(): PromoBannerConfig | null {
  const imageUrl = (import.meta.env.VITE_PROMO_BANNER_IMAGE as string | undefined)?.trim();
  const href = (import.meta.env.VITE_PROMO_BANNER_URL as string | undefined)?.trim();
  if (!imageUrl || !href) return null;
  const alt = (import.meta.env.VITE_PROMO_BANNER_ALT as string | undefined)?.trim() || 'Patrocinador';
  return { imageUrl, href, alt };
}

function phaseLabel(phase: PublicRoomSummary['phase']): string {
  if (phase === 'lobby') return 'Aguardando';
  if (phase === 'pre_start') return 'Largada';
  if (phase === 'racing') return 'Em regata';
  return 'Finalizada';
}

function pingTier(ms: number | null): 'is-good' | 'is-mid' | 'is-high' {
  if (ms === null || ms < 70) return 'is-good';
  if (ms < 150) return 'is-mid';
  return 'is-high';
}

export function Entrada({
  initialCode,
  errorCode,
  errorMessage,
  publicRooms,
  pingMs,
  loadingRooms,
  boatCustom,
  promoBanner,
  onChangeBoatCustom,
  onRefreshRooms,
  onCreateRoom,
  onJoinRoom,
  onClearError
}: EntradaProps) {
  const [nick, setNick] = useState('');
  const [code, setCode] = useState(initialCode);
  const [localError, setLocalError] = useState<{ field: 'nick' | 'code'; text: string } | null>(null);
  const nickInputRef = useRef<HTMLInputElement | null>(null);

  const activeBanner = promoBanner ?? readEnvPromoBanner();

  const nickError = localError?.field === 'nick'
    ? localError.text
    : (errorCode === 'nick_invalido' ? errorMessage : null);

  const codeError = localError?.field === 'code'
    ? localError.text
    : (errorCode && errorCode !== 'nick_invalido' ? errorMessage : null);

  function validateNick(): string | null {
    const trimmed = nick.trim();
    if (trimmed.length < 2 || trimmed.length > 16) {
      setLocalError({ field: 'nick', text: 'Use de 2 a 16 caracteres' });
      nickInputRef.current?.focus();
      return null;
    }
    return trimmed;
  }

  function handleCreate(): void {
    const valid = validateNick();
    if (!valid) return;
    setLocalError(null);
    onCreateRoom(valid);
  }

  function handleJoin(e: FormEvent): void {
    e.preventDefault();
    const valid = validateNick();
    if (!valid) return;
    const cleanCode = code.trim().toUpperCase();
    if (cleanCode.length !== 4) {
      setLocalError({ field: 'code', text: 'Código inválido (4 letras/números)' });
      return;
    }
    setLocalError(null);
    onJoinRoom(valid, cleanCode);
  }

  function handleJoinPublic(roomCode: string): void {
    const valid = validateNick();
    if (!valid) return;
    setLocalError(null);
    onJoinRoom(valid, roomCode);
  }

  return (
    <div className="entry-stage">
      {/* Unified left game dock — leaves 65% of the viewport open for the 3D Optimist & sea */}
      <aside className="entry-dock ui-interactive">
        <div className="entry-left-col">
        <header className="entry-brand">
          <div className="entry-brand-eyebrow">
            <span className="material-symbols-outlined" style={{ fontSize: 15 }}>sailing</span>
            <span>CLASSE OPTIMIST · 20 BARCOS</span>
          </div>
          <h1 className="entry-brand-title">
            SAILING <span className="entry-brand-accent">CHAMPIONS</span>
          </h1>
        </header>

        <section className="entry-form-block">
          <div className="entry-input-wrap">
            <label htmlFor="entrada-nick" className="entry-label">Seu nome na regata</label>
            <div className={`entry-input-box${nickError ? ' is-error' : ''}`}>
              <span className="material-symbols-outlined entry-input-icon" aria-hidden="true">
                person
              </span>
              <input
                ref={nickInputRef}
                id="entrada-nick"
                type="text"
                maxLength={16}
                placeholder="Digite seu nick..."
                value={nick}
                onChange={(e) => {
                  setNick(e.target.value);
                  setLocalError(null);
                  onClearError();
                }}
                className="entry-input"
                autoComplete="off"
              />
            </div>
            {nickError && <div className="field-error">{nickError}</div>}
          </div>

          {/* Boat customization: sail letters + number + hull color (live 3D preview!) */}
          <div className="entry-custom-block">
            <span className="entry-label">Sua vela e casco</span>
            <div className="entry-custom-row">
              <div className="entry-sail-inputs">
                <input
                  type="text"
                  maxLength={3}
                  aria-label="Letras da vela"
                  title="Letras da vela (ex: BRA)"
                  value={boatCustom.sailLetters}
                  onChange={(e) => {
                    const letters = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
                    onChangeBoatCustom({ ...boatCustom, sailLetters: letters });
                  }}
                  className="entry-sail-letters tabular"
                  placeholder="BRA"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  aria-label="Número da vela"
                  title="Número da vela (ex: 4166)"
                  value={boatCustom.sailNumber}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 4);
                    onChangeBoatCustom({ ...boatCustom, sailNumber: digits });
                  }}
                  className="entry-sail-number tabular"
                  placeholder="4166"
                />
              </div>

              <div className="entry-hull-swatches" role="radiogroup" aria-label="Cor do casco">
                {HULL_COLOR_PRESETS.map((preset) => {
                  const active = boatCustom.hullColor.toLowerCase() === preset.hex.toLowerCase();
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={preset.label}
                      title={preset.label}
                      className={`entry-hull-swatch${active ? ' is-active' : ''}`}
                      style={{ backgroundColor: preset.hex }}
                      onClick={() => onChangeBoatCustom({ ...boatCustom, hullColor: preset.hex })}
                    />
                  );
                })}
              </div>
            </div>

            <div className="entry-mode-block">
              <div className="entry-mode-head">
                <span className="entry-label">Modo de controle</span>
                <span className="entry-mode-hint">
                  {boatCustom.sailingMode === 'casual'
                    ? 'Vela, bolina e bordo auto'
                    : 'Controle 100% manual'}
                </span>
              </div>
              <div className="entry-mode-tabs" role="radiogroup" aria-label="Modo de controle">
                <button
                  type="button"
                  role="radio"
                  aria-checked={boatCustom.sailingMode === 'casual'}
                  className={`entry-mode-tab${boatCustom.sailingMode === 'casual' ? ' is-active' : ''}`}
                  onClick={() => onChangeBoatCustom({ ...boatCustom, sailingMode: 'casual' })}
                >
                  Casual
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={boatCustom.sailingMode === 'simulation'}
                  className={`entry-mode-tab${boatCustom.sailingMode === 'simulation' ? ' is-active' : ''}`}
                  onClick={() => onChangeBoatCustom({ ...boatCustom, sailingMode: 'simulation' })}
                >
                  Simulação
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCreate}
            className="entry-cta-primary"
          >
            <span className="material-symbols-outlined" style={{ fontSize: 20 }}>add_circle</span>
            <span>Criar sala</span>
          </button>
        </section>
        </div>

        <div className="entry-right-col">
          <form onSubmit={handleJoin} className="entry-code-form">
            <div className={`entry-code-box${codeError ? ' is-error' : ''}`}>
              <input
                id="entrada-codigo"
                type="text"
                maxLength={4}
                placeholder="CÓDIGO"
                aria-label="Código da sala"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.toUpperCase());
                  setLocalError(null);
                  onClearError();
                }}
                className="entry-code-input tabular"
                autoComplete="off"
              />
              <button type="submit" className="entry-code-btn">
                Entrar
              </button>
            </div>
            {codeError && <div className="field-error">{codeError}</div>}
          </form>

        <section className="entry-rooms-block" aria-label="Salas abertas">
          <div className="entry-rooms-head">
            <div className="entry-rooms-head-left">
              <h2 className="entry-rooms-title">Salas abertas</h2>
              <span className="rooms-count tabular">{publicRooms.length}</span>
            </div>

            <div className="entry-rooms-head-right">
              {pingMs !== null && (
                <span className="ping-badge tabular" title="Latência até o servidor">
                  <span className={`ping-dot ${pingTier(pingMs)}`} />
                  {pingMs} ms
                </span>
              )}
              <button
                type="button"
                className="rooms-refresh-btn"
                onClick={onRefreshRooms}
                disabled={loadingRooms}
                aria-label="Atualizar lista de salas"
                title="Atualizar salas"
              >
                <span className="material-symbols-outlined" style={{ fontSize: 17 }}>
                  refresh
                </span>
              </button>
            </div>
          </div>

          <div className="entry-rooms-list">
            {publicRooms.length === 0 ? (
              <div className="entry-rooms-empty">
                Nenhuma sala aberta no momento. Crie a primeira!
              </div>
            ) : (
              publicRooms.map((room) => {
                const canJoin = room.phase === 'lobby' && room.playerCount < room.maxPlayers;
                return (
                  <div key={room.code} className="room-row">
                    <div className="room-row-info">
                      <div className="room-row-top">
                        <span className="room-code-chip tabular">{room.code}</span>
                        <span className="room-host-name">{room.hostNick}</span>
                      </div>
                      <div className="room-row-meta tabular">
                        <span>{room.playerCount}/{room.maxPlayers}</span>
                        <span>·</span>
                        <span>{getCourseDefinition(room.courseId ?? 'medio').name}</span>
                        <span>·</span>
                        <span>{phaseLabel(room.phase)}</span>
                        {pingMs !== null && (
                          <>
                            <span>·</span>
                            <span className="room-row-ping">
                              <span className={`ping-dot ${pingTier(pingMs)}`} />
                              {pingMs}ms
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`btn ${canJoin ? 'btn-primary' : 'btn-ghost'} room-join-btn`}
                      disabled={!canJoin}
                      onClick={() => handleJoinPublic(room.code)}
                    >
                      {canJoin ? 'Entrar' : phaseLabel(room.phase)}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>
        </div>
      </aside>

      {/* Conditional Promo / Ad Banner Slot — renders NOTHING when no banner is configured */}
      {activeBanner && (
        <a
          href={activeBanner.href}
          target="_blank"
          rel="noopener noreferrer sponsored"
          className="entry-promo-banner ui-interactive"
          aria-label={activeBanner.alt ?? 'Patrocinador'}
        >
          <span className="entry-promo-tag">PATROCÍNIO</span>
          <img
            src={activeBanner.imageUrl}
            alt={activeBanner.alt ?? 'Patrocinador'}
            className="entry-promo-img"
          />
        </a>
      )}
    </div>
  );
}
