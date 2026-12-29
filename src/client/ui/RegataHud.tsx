import { getTargetLabel, getTargetPosition } from '../../shared/course.ts';
import type { PenaltyReason, RoomStateSnapshot } from '../../shared/protocol.ts';
import type { ConnectionStatus } from '../net/client.ts';
import type { LookDirection } from '../scene/SceneEngine.ts';

interface RegataHudProps {
  state: RoomStateSnapshot;
  playerId: string;
  isDesktop: boolean;
  connectionStatus: ConnectionStatus;
  activeToast: PenaltyReason | null;
  touchState: { steer: number; sheet: number; look: LookDirection };
  onTouchSteer: (val: -1 | 0 | 1) => void;
  onTouchSheet: (val: -1 | 0 | 1) => void;
  onTouchDagger: (delta: -1 | 1) => void;
  onTouchLook: (dir: LookDirection) => void;
  onRetryReconnect: () => void;
  onLeave: () => void;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `-${mm}:${ss}`;
}

function penaltyLabel(reason: PenaltyReason): string {
  if (reason === 'ocs') return 'Queima de largada';
  if (reason === 'buoy') return 'Toque em boia';
  return 'Colisão';
}

export function RegataHud({
  state,
  playerId,
  isDesktop,
  connectionStatus,
  activeToast,
  touchState,
  onTouchSteer,
  onTouchSheet,
  onTouchDagger,
  onTouchLook,
  onRetryReconnect,
  onLeave
}: RegataHudProps) {
  const myBoat = state.boats.find((b) => b.id === playerId);
  const myRank = state.ranking.find((r) => r.id === playerId);

  const topFive = state.ranking.slice(0, 5);
  const showSelfSeparate = Boolean(myRank && myRank.position > 5);

  // Compute relative bearing angle from boat heading to next mark for the top arrow.
  let arrowDeg = 0;
  let markLabel = 'Largada';
  if (myBoat) {
    const target = getTargetPosition(myBoat.nextMark, myBoat.ocs);
    markLabel = getTargetLabel(myBoat.nextMark, myBoat.ocs);
    const bearingWorld = Math.atan2(target.x - myBoat.x, -(target.z - myBoat.z));
    arrowDeg = ((bearingWorld - myBoat.heading) * 180) / Math.PI;
  }

  const isPreStart = state.phase === 'pre_start';
  const isFinalTen = isPreStart && state.countdownSeconds <= 10;
  const penaltySeconds = myBoat?.penaltySeconds ?? 0;
  const legPct = Math.round((myBoat?.legSpeedRatio ?? 0) * 100);
  const legBarPct = Math.min(100, legPct);
  const legColor =
    legPct >= 100
      ? '#38bdf8'
      : legPct >= 80
        ? '#22c55e'
        : legPct >= 45
          ? '#f59e0b'
          : '#94a8b8';

  return (
    <div className="ui-layer">
      {/* Top-left: Classification */}
      {isDesktop ? (
        <div
          aria-label="Classificação"
          className="tabular"
          style={{
            position: 'absolute',
            top: 16,
            left: 16,
            width: 196,
            background: 'rgba(13, 25, 34, 0.90)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: 10,
            padding: 8,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
            display: 'flex',
            flexDirection: 'column',
            gap: 2
          }}
        >
          {topFive.map((r) => {
            const isMe = r.id === playerId;
            return (
              <div
                key={r.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: isMe ? '5px 8px' : '4px 8px',
                  borderRadius: 6,
                  background: isMe ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
                  fontSize: 13
                }}
              >
                <span style={{ width: 22, textAlign: 'right', fontWeight: isMe ? 700 : 600, color: isMe ? '#ff8243' : '#c4d5e2' }}>
                  {r.position}
                </span>
                <span style={{ fontWeight: isMe ? 700 : 500, color: isMe ? '#ffffff' : '#f3f6f8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {r.nick}
                </span>
              </div>
            );
          })}
          {showSelfSeparate && myRank && (
            <>
              <div style={{ height: 1, background: 'rgba(255, 255, 255, 0.16)', margin: '4px 2px' }} />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '5px 8px',
                  borderRadius: 6,
                  background: 'rgba(255, 255, 255, 0.12)',
                  fontSize: 13
                }}
              >
                <span style={{ width: 22, textAlign: 'right', fontWeight: 700, color: '#ff8243' }}>{myRank.position}</span>
                <span style={{ fontWeight: 700, color: '#ffffff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {myRank.nick}
                </span>
              </div>
            </>
          )}
        </div>
      ) : (
        <div
          aria-label="Classificação"
          className="tabular"
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            background: 'rgba(13, 25, 34, 0.90)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: 8,
            padding: '7px 11px',
            fontSize: 13,
            fontWeight: 600
          }}
        >
          {myRank ? `${myRank.position}º / ${state.ranking.length}` : `1º / ${state.boats.length}`}
        </div>
      )}

      {/* Top-center: Buoy directional arrow + Start countdown */}
      <div
        style={{
          position: 'absolute',
          top: isDesktop ? 16 : 10,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8
        }}
      >
        <div
          style={{
            background: 'rgba(13, 25, 34, 0.90)',
            border: `1px solid ${myBoat?.ocs ? 'rgba(166, 38, 20, 0.85)' : 'rgba(255, 255, 255, 0.16)'}`,
            borderRadius: 10,
            padding: isDesktop ? '8px 14px' : '6px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
            whiteSpace: 'nowrap'
          }}
        >
          {myBoat?.ocs ? (
            <span aria-hidden="true" className="ms-icon" style={{ fontSize: isDesktop ? 22 : 18, color: '#ff8243' }}>
              u_turn_left
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="ms-icon-fill"
              style={{
                fontSize: isDesktop ? 22 : 18,
                color: '#ff8243',
                transform: `rotate(${arrowDeg}deg)`,
                transition: 'transform 0.08s linear'
              }}
            >
              navigation
            </span>
          )}
          <span style={{ fontSize: isDesktop ? 14 : 13, fontWeight: 600 }}>{markLabel}</span>
          {isPreStart && (
            <span
              className="tabular"
              style={
                isFinalTen
                  ? {
                      background: '#a62614',
                      color: '#ffffff',
                      borderRadius: 6,
                      padding: '3px 8px',
                      fontSize: isDesktop ? 16 : 14,
                      fontWeight: 700
                    }
                  : { fontSize: isDesktop ? 16 : 14, fontWeight: 700 }
              }
            >
              {formatCountdown(state.countdownSeconds)}
            </span>
          )}
        </div>

        {/* Leg max-speed utilization indicator (% of max possible speed for current leg) */}
        {myBoat && (
          <div
            aria-label={`Velocidade da pernada: ${legPct}% do máximo possível`}
            className="tabular"
            style={{
              background: 'rgba(13, 25, 34, 0.84)',
              border: `1px solid ${legPct >= 100 ? 'rgba(56, 189, 248, 0.55)' : 'rgba(255, 255, 255, 0.14)'}`,
              borderRadius: 9,
              padding: isDesktop ? '5px 12px 6px' : '4px 10px 5px',
              boxShadow: '0 6px 18px rgba(0, 0, 0, 0.24)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              minWidth: isDesktop ? 210 : 164
            }}
          >
            <div
              style={{
                flex: 1,
                height: isDesktop ? 6 : 5,
                borderRadius: 999,
                background: 'rgba(255, 255, 255, 0.14)',
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  width: `${legBarPct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background:
                    legPct >= 100
                      ? 'linear-gradient(90deg, #22c55e 0%, #38bdf8 100%)'
                      : legPct >= 80
                        ? 'linear-gradient(90deg, #eab308 0%, #22c55e 100%)'
                        : legPct >= 45
                          ? 'linear-gradient(90deg, #f97316 0%, #f59e0b 100%)'
                          : '#94a8b8',
                  transition: 'width 0.12s linear, background 0.2s ease'
                }}
              />
            </div>
            <span style={{ fontSize: isDesktop ? 13 : 12, fontWeight: 700, color: legColor, minWidth: 36, textAlign: 'right' }}>
              {legPct}%
            </span>
          </div>
        )}

        {connectionStatus === 'reconnecting' && (
          <div
            role="status"
            style={{
              background: 'rgba(13, 25, 34, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.20)',
              borderRadius: 8,
              padding: '6px 12px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              fontSize: 13,
              fontWeight: 500
            }}
          >
            <span aria-hidden="true" className="ms-icon" style={{ fontSize: 16, color: '#c4d5e2' }}>sync</span>
            <span>Reconectando...</span>
          </div>
        )}
      </div>

      {/* Top-right: Accumulated penalties (only shown when > 0s) */}
      {penaltySeconds > 0 && (
        <div
          style={{
            position: 'absolute',
            top: isDesktop ? 16 : 10,
            right: isDesktop ? 16 : 10,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: 8
          }}
        >
          <div
            role="status"
            className="tabular"
            style={{
              background: '#a62614',
              color: '#ffffff',
              borderRadius: 8,
              padding: isDesktop ? '7px 12px' : '6px 10px',
              fontSize: isDesktop ? 15 : 13,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              boxShadow: '0 8px 20px rgba(0, 0, 0, 0.32)'
            }}
          >
            <span aria-hidden="true" className="ms-icon" style={{ fontSize: 16 }}>flag</span>
            <span>+{penaltySeconds}s</span>
          </div>

          {activeToast && (
            <div
              role="alert"
              style={{
                background: 'rgba(13, 25, 34, 0.92)',
                border: '1px solid rgba(166, 38, 20, 0.72)',
                borderRadius: 8,
                padding: isDesktop ? '7px 12px' : '6px 10px',
                fontSize: isDesktop ? 13 : 12,
                fontWeight: 500,
                whiteSpace: 'nowrap'
              }}
            >
              {penaltyLabel(activeToast)}
            </div>
          )}
        </div>
      )}

      {/* Mobile landscape touch controls */}
      {!isDesktop && (
        <>
          <button
            type="button"
            aria-label="Olhar bombordo"
            className={`touch-btn${touchState.look === 'left' ? ' active' : ''}`}
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', minWidth: 48, height: 44, padding: '0 10px' }}
            onPointerDown={() => onTouchLook('left')}
            onPointerUp={() => onTouchLook('forward')}
            onPointerCancel={() => onTouchLook('forward')}
            onPointerLeave={() => onTouchLook('forward')}
          >
            Esq
          </button>

          <button
            type="button"
            aria-label="Olhar boreste"
            className={`touch-btn${touchState.look === 'right' ? ' active' : ''}`}
            style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', minWidth: 48, height: 44, padding: '0 10px' }}
            onPointerDown={() => onTouchLook('right')}
            onPointerUp={() => onTouchLook('forward')}
            onPointerCancel={() => onTouchLook('forward')}
            onPointerLeave={() => onTouchLook('forward')}
          >
            Dir
          </button>

          <button
            type="button"
            aria-label="Olhar para trás"
            className={`touch-btn${touchState.look === 'back' ? ' active' : ''}`}
            style={{ position: 'absolute', left: 12, bottom: 72, minWidth: 56, height: 44, padding: '0 12px' }}
            onPointerDown={() => onTouchLook('back')}
            onPointerUp={() => onTouchLook('forward')}
            onPointerCancel={() => onTouchLook('forward')}
            onPointerLeave={() => onTouchLook('forward')}
          >
            Trás
          </button>

          <div style={{ position: 'absolute', left: 12, bottom: 12, display: 'flex', gap: 8 }}>
            <button
              type="button"
              aria-label="Leme para bombordo"
              className={`touch-btn${touchState.steer === -1 ? ' active' : ''}`}
              style={{ width: 52, height: 52 }}
              onPointerDown={() => onTouchSteer(-1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerCancel={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
            >
              <span aria-hidden="true" className="ms-icon" style={{ fontSize: 24 }}>arrow_back</span>
            </button>
            <button
              type="button"
              aria-label="Leme para boreste"
              className={`touch-btn${touchState.steer === 1 ? ' active' : ''}`}
              style={{ width: 52, height: 52 }}
              onPointerDown={() => onTouchSteer(1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerCancel={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
            >
              <span aria-hidden="true" className="ms-icon" style={{ fontSize: 24 }}>arrow_forward</span>
            </button>
          </div>

          <div style={{ position: 'absolute', right: 12, bottom: 12, display: 'flex', gap: 8, alignItems: 'flex-end' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                aria-label="Subir bolina"
                className="touch-btn"
                style={{ minWidth: 78, height: 46, padding: '0 10px' }}
                onClick={() => onTouchDagger(-1)}
              >
                <span>Bolina</span>
                <span aria-hidden="true" className="ms-icon" style={{ fontSize: 18 }}>keyboard_arrow_up</span>
              </button>
              <button
                type="button"
                aria-label="Descer bolina"
                className="touch-btn"
                style={{ minWidth: 78, height: 46, padding: '0 10px' }}
                onClick={() => onTouchDagger(1)}
              >
                <span>Bolina</span>
                <span aria-hidden="true" className="ms-icon" style={{ fontSize: 18 }}>keyboard_arrow_down</span>
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className={`touch-btn${touchState.sheet === -1 ? ' active' : ''}`}
                style={{ minWidth: 68, height: 46, padding: '0 12px' }}
                onPointerDown={() => onTouchSheet(-1)}
                onPointerUp={() => onTouchSheet(0)}
                onPointerCancel={() => onTouchSheet(0)}
                onPointerLeave={() => onTouchSheet(0)}
              >
                Folgar
              </button>
              <button
                type="button"
                className={`touch-btn${touchState.sheet === 1 ? ' active' : ''}`}
                style={{ minWidth: 68, height: 46, padding: '0 12px' }}
                onPointerDown={() => onTouchSheet(1)}
                onPointerUp={() => onTouchSheet(0)}
                onPointerCancel={() => onTouchSheet(0)}
                onPointerLeave={() => onTouchSheet(0)}
              >
                Caçar
              </button>
            </div>
          </div>
        </>
      )}

      {/* Connection lost modal */}
      {connectionStatus === 'lost' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(8, 17, 24, 0.68)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            pointerEvents: 'auto'
          }}
        >
          <div className="glass-panel" style={{ width: 340, textAlign: 'center', alignItems: 'center', gap: 16 }}>
            <span aria-hidden="true" className="ms-icon" style={{ fontSize: 36, color: '#ffb3a7' }}>wifi_off</span>
            <div style={{ fontSize: 18, fontWeight: 700 }}>Conexão perdida</div>
            <div style={{ display: 'flex', gap: 10, width: '100%' }}>
              <button type="button" onClick={onRetryReconnect} className="btn btn-primary" style={{ flex: 1 }}>
                Tentar reconectar
              </button>
              <button type="button" onClick={onLeave} className="btn btn-secondary">
                Sair da sala
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
