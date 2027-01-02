import React from 'react';
import { getTargetLabel as getCourseTargetLabel, getTargetPosition } from '../../shared/course.ts';
import type { BoatSnapshot, PenaltyReason, RoomStateSnapshot } from '../../shared/protocol.ts';
import {
  convertBoatSpeed,
  convertWindSpeed,
  getSecondarySpeedUnit,
  getSpeedUnitLabel,
  type GameSettings,
  type SailingMode,
} from '../settings.ts';

export interface ActiveKeyIndicators {
  left: boolean;
  right: boolean;
  sheetOut: boolean;
  sheetIn: boolean;
}

export interface RegataHudProps {
  roomState: RoomStateSnapshot;
  myId: string | null;
  myBoat: BoatSnapshot | null;
  isDesktop: boolean;
  settings: GameSettings;
  isFullscreen: boolean;
  activeKeys: ActiveKeyIndicators;
  touchUi: { steer: number; sheet: number };
  disconnected: boolean;
  pingMs?: number | null;
  activeToast?: PenaltyReason | null;
  sailingMode: SailingMode;
  autoTacking: boolean;
  onTriggerAutoTack: () => void;
  onTouchSteer: (value: -1 | 0 | 1) => void;
  onTouchSheet: (value: -1 | 0 | 1) => void;
  onTouchDagger: (delta: -1 | 1) => void;
  onToggleFullscreen: () => void;
  onOpenSettings: () => void;
  onResetCamera: () => void;
  onRetryReconnect: () => void;
  onLeave: () => void;
}

function formatClock(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getWindTierClass(windKts: number): string {
  if (windKts >= 15.5) return 'is-gust';
  if (windKts >= 10.5) return 'is-medium';
  return 'is-light';
}

function penaltyLabel(reason: PenaltyReason): string {
  if (reason === 'ocs') return 'Queima de largada';
  if (reason === 'buoy') return 'Toque em boia';
  return 'Colisão';
}

function pingTierClass(ms: number): 'is-good' | 'is-mid' | 'is-high' {
  if (ms < 70) return 'is-good';
  if (ms < 150) return 'is-mid';
  return 'is-high';
}

export const RegataHud: React.FC<RegataHudProps> = ({
  roomState,
  myId,
  myBoat,
  isDesktop,
  settings,
  isFullscreen,
  activeKeys,
  touchUi,
  disconnected,
  pingMs,
  activeToast,
  sailingMode,
  autoTacking,
  onTriggerAutoTack,
  onTouchSteer,
  onTouchSheet,
  onTouchDagger,
  onToggleFullscreen,
  onOpenSettings,
  onResetCamera,
  onRetryReconnect,
  onLeave,
}) => {
  const totalBoats = Math.max(1, roomState.boats.length);
  const myRank = roomState.ranking.find((r) => r.id === myId)?.position ?? 1;

  const speedMs = myBoat?.speed ?? 0;
  const primarySpeed = convertBoatSpeed(speedMs, settings.speedUnit);
  const secondaryUnit = getSecondarySpeedUnit(settings.speedUnit);
  const secondarySpeed = convertBoatSpeed(speedMs, secondaryUnit);

  const windVal = convertWindSpeed(roomState.windSpeedKts, settings.speedUnit);
  const unitLabel = getSpeedUnitLabel(settings.speedUnit);
  const secondaryLabel = getSpeedUnitLabel(secondaryUnit);

  const legPct = Math.round((myBoat?.legSpeedRatio ?? 0) * 100);
  const gaugeFillPct = Math.max(0, Math.min(100, (myBoat?.legSpeedRatio ?? 0) * 100));
  const isSurfing = (myBoat?.legSpeedRatio ?? 0) > 1.02;

  const daggerNotch = myBoat?.daggerNotch ?? 4;

  const isOcs = Boolean(myBoat?.ocs);
  const targetLabel = getCourseTargetLabel(myBoat?.nextMark ?? 'start', isOcs, roomState.courseId);

  let arrowDeg = 0;
  if (myBoat) {
    const target = getTargetPosition(myBoat.nextMark, myBoat.ocs, roomState.courseId);
    const bearingWorld = Math.atan2(target.x - myBoat.x, -(target.z - myBoat.z));
    arrowDeg = ((bearingWorld - myBoat.heading) * 180) / Math.PI;
  }

  const leftActive = touchUi.steer < 0 || activeKeys.left;
  const rightActive = touchUi.steer > 0 || activeKeys.right;
  const folgarActive = touchUi.sheet < 0 || activeKeys.sheetOut;
  const cacarActive = touchUi.sheet > 0 || activeKeys.sheetIn;
  const isDownwind = Math.abs(myBoat?.awa ?? 0) >= 2.05;

  return (
    <div className="sc-hud-root">
      {/* TOPO ESQUERDO: compacto em 1 linha */}
      <div className="sc-hud-top-left">
        <div className="sc-race-card">
          <div className="sc-pos-value">
            <span className="sc-pos-main">{myRank}º</span>
            <span className="sc-pos-total">/{totalBoats}</span>
          </div>
          <div className="sc-race-divider" />
          <span className={`sc-time-value ${roomState.phase === 'pre_start' ? 'is-countdown' : ''}`}>
            {roomState.phase === 'pre_start'
              ? `-${formatClock(roomState.countdownSeconds)}`
              : formatClock(roomState.raceTimeSeconds)}
          </span>
          {typeof pingMs === 'number' && (
            <>
              <div className="sc-race-divider" />
              <span className="sc-hud-ping tabular" title="Latência (ping)">
                <span className={`ping-dot ${pingTierClass(pingMs)}`} />
                {pingMs}ms
              </span>
            </>
          )}
        </div>

        {(myBoat?.penaltySeconds ?? 0) > 0 && (
          <div className="sc-penalty-badge" role="status">
            <span className="sc-penalty-dot">P</span>
            <span>+{myBoat?.penaltySeconds}s</span>
            {activeToast && <span style={{ fontWeight: 700, opacity: 0.92 }}>· {penaltyLabel(activeToast)}</span>}
          </div>
        )}

        {roomState.finishCutoffRemainingSeconds !== null && (
          <div className="sc-cutoff-badge">
            Fim: {formatClock(roomState.finishCutoffRemainingSeconds)}
          </div>
        )}
      </div>

      {/* TOPO CENTRAL: colado no topo, sem seta 3D */}
      <div className="sc-hud-top-center">
        <div className="sc-center-telemetry">
          <div className={`sc-objective-pill ${isOcs ? 'is-ocs' : ''}`}>
            {isOcs ? (
              <span className="material-symbols-outlined sc-obj-icon">u_turn_left</span>
            ) : (
              <span
                className="ms-icon-fill sc-obj-icon"
                style={{ transform: `rotate(${arrowDeg}deg)`, transition: 'transform 0.08s linear' }}
              >
                navigation
              </span>
            )}
            <span className="sc-obj-text">{targetLabel}</span>
          </div>

          <div className={`sc-wind-pill ${getWindTierClass(roomState.windSpeedKts)}`}>
            <span className="material-symbols-outlined sc-wind-icon">air</span>
            <span className="sc-wind-num">{windVal.toFixed(1)}</span>
            <span className="sc-wind-unit">{unitLabel}</span>
          </div>
        </div>
      </div>

      {/* TOPO DIREITO */}
      <div className="sc-hud-top-right">
        <button
          type="button"
          className="sc-icon-btn sc-hud-icon-btn ui-interactive"
          onClick={onResetCamera}
          title="Centralizar câmera"
          aria-label="Centralizar câmera"
        >
          <span className="material-symbols-outlined">my_location</span>
        </button>

        <button
          type="button"
          className="sc-icon-btn sc-hud-icon-btn ui-interactive"
          onClick={onToggleFullscreen}
          title={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          aria-label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
        >
          <span className="material-symbols-outlined">
            {isFullscreen ? 'fullscreen_exit' : 'fullscreen'}
          </span>
        </button>

        <button
          type="button"
          className="sc-icon-btn sc-hud-icon-btn ui-interactive"
          onClick={onOpenSettings}
          title="Configurações"
          aria-label="Configurações"
        >
          <span className="material-symbols-outlined">settings</span>
        </button>

        <button
          type="button"
          className="sc-icon-btn sc-hud-icon-btn sc-icon-btn--danger ui-interactive"
          onClick={onLeave}
          title="Sair da regata"
          aria-label="Sair da regata"
        >
          <span className="material-symbols-outlined">logout</span>
        </button>
      </div>

      {disconnected && (
        <div className="sc-disconnect-banner ui-interactive">
          <span>Conexão instável</span>
          <button type="button" className="sc-retry-btn" onClick={onRetryReconnect}>
            Reconectar
          </button>
        </div>
      )}

      {/* LADO ESQUERDO: CAMBADA/JIBE AUTO (Casual) + LEME */}
      <div className="sc-controls-left">
        {sailingMode === 'casual' && (
          <button
            type="button"
            className={`sc-autopilot-btn ui-interactive ${autoTacking ? 'is-tacking' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onTriggerAutoTack();
            }}
            aria-label={isDownwind ? 'Executar jibe automático' : 'Executar cambada automática'}
            title="Bordo automático para o ângulo ideal no lado oposto (T)"
          >
            <span className="material-symbols-outlined" style={{ fontSize: 15 }}>swap_horiz</span>
            <span>{autoTacking ? 'Virando...' : isDownwind ? 'Jibe' : 'Cambar'}</span>
            {isDesktop && <kbd className="sc-keycap">T</kbd>}
          </button>
        )}

        <div className="sc-steer-pad">
          <button
            type="button"
            className={`sc-console-btn sc-console-btn--steer ui-interactive ${leftActive ? 'is-pressed' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onTouchSteer(-1);
            }}
            onPointerUp={() => onTouchSteer(0)}
            onPointerCancel={() => onTouchSteer(0)}
            onPointerLeave={() => {
              if (touchUi.steer < 0) onTouchSteer(0);
            }}
            aria-label="Leme para bombordo"
          >
            <span className="material-symbols-outlined sc-btn-glyph">chevron_left</span>
            {isDesktop && <kbd className="sc-keycap">←</kbd>}
          </button>

          <button
            type="button"
            className={`sc-console-btn sc-console-btn--steer ui-interactive ${rightActive ? 'is-pressed' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onTouchSteer(1);
            }}
            onPointerUp={() => onTouchSteer(0)}
            onPointerCancel={() => onTouchSteer(0)}
            onPointerLeave={() => {
              if (touchUi.steer > 0) onTouchSteer(0);
            }}
            aria-label="Leme para boreste"
          >
            <span className="material-symbols-outlined sc-btn-glyph">chevron_right</span>
            {isDesktop && <kbd className="sc-keycap">→</kbd>}
          </button>
        </div>
      </div>

      {/* CENTRO INFERIOR: barra fina de velocidade rente à borda (não cobre o barco) */}
      <div className="sc-speedo-cluster">
        <div className="sc-speedo-inline">
          <div className="sc-speedo-readout">
            <span className={`sc-speedo-number ${isSurfing ? 'is-surf' : ''}`}>
              {primarySpeed.toFixed(1)}
            </span>
            <span className="sc-speedo-unit-main">{unitLabel}</span>
            {isDesktop && (
              <span className="sc-speedo-unit-sub">
                ({secondarySpeed.toFixed(1)} {secondaryLabel})
              </span>
            )}
          </div>

          <div className="sc-speedo-bar-track" aria-label={`Velocidade ${legPct}%`}>
            <div
              className={`sc-speedo-bar-fill ${isSurfing ? 'is-surf' : ''}`}
              style={{ width: `${gaugeFillPct}%` }}
            />
          </div>

          <span className={`sc-eff-chip ${isSurfing ? 'is-surf' : ''}`}>{legPct}%</span>
        </div>
      </div>

      {/* LADO DIREITO: BOLINA + VELA (Simulação) ou indicador discreto (Casual) */}
      {sailingMode === 'casual' ? (
        <div className="sc-controls-right">
          <div className="sc-casual-badge" title="Vela e bolina ajustadas automaticamente">
            <span className="material-symbols-outlined" style={{ fontSize: 15 }}>auto_awesome</span>
            <span>Casual · Auto</span>
          </div>
        </div>
      ) : (
      <div className="sc-controls-right">
        <div className="sc-control-group">
          <div className="sc-dagger-leds" aria-label={`Nível da bolina ${daggerNotch} de 4`}>
            {[1, 2, 3, 4].map((lvl) => (
              <span key={lvl} className={`sc-led ${daggerNotch >= lvl ? 'is-on' : ''}`} />
            ))}
          </div>

          <button
            type="button"
            className="sc-console-btn sc-console-btn--action ui-interactive"
            onClick={(e) => {
              e.stopPropagation();
              onTouchDagger(-1);
            }}
            aria-label="Subir bolina"
          >
            <span className="sc-btn-label">Bolina</span>
            <span className="material-symbols-outlined sc-btn-mini-icon">expand_less</span>
            {isDesktop && <kbd className="sc-keycap">E</kbd>}
          </button>

          <button
            type="button"
            className="sc-console-btn sc-console-btn--action ui-interactive"
            onClick={(e) => {
              e.stopPropagation();
              onTouchDagger(1);
            }}
            aria-label="Descer bolina"
          >
            <span className="sc-btn-label">Bolina</span>
            <span className="material-symbols-outlined sc-btn-mini-icon">expand_more</span>
            {isDesktop && <kbd className="sc-keycap">Q</kbd>}
          </button>
        </div>

        <div className="sc-control-group">
          <button
            type="button"
            className={`sc-console-btn sc-console-btn--sail ui-interactive ${folgarActive ? 'is-pressed' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onTouchSheet(-1);
            }}
            onPointerUp={() => onTouchSheet(0)}
            onPointerCancel={() => onTouchSheet(0)}
            onPointerLeave={() => {
              if (touchUi.sheet < 0) onTouchSheet(0);
            }}
            aria-label="Folgar vela"
          >
            <span className="sc-btn-label">Folgar</span>
            {isDesktop && <kbd className="sc-keycap">↑</kbd>}
          </button>

          <button
            type="button"
            className={`sc-console-btn sc-console-btn--sail sc-console-btn--accent ui-interactive ${cacarActive ? 'is-pressed' : ''}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onTouchSheet(1);
            }}
            onPointerUp={() => onTouchSheet(0)}
            onPointerCancel={() => onTouchSheet(0)}
            onPointerLeave={() => {
              if (touchUi.sheet > 0) onTouchSheet(0);
            }}
            aria-label="Caçar vela"
          >
            <span className="sc-btn-label">Caçar</span>
            {isDesktop && <kbd className="sc-keycap">↓</kbd>}
          </button>
        </div>
      </div>
      )}
    </div>
  );
};
