import type { RoomStateSnapshot } from '../../shared/protocol.ts';

interface ResultadoProps {
  state: RoomStateSnapshot;
  playerId: string;
  isDesktop: boolean;
  onNewRace: () => void;
  onLeave: () => void;
}

function formatRaceTime(seconds: number | null): string {
  if (seconds === null) return '—';
  const s = Math.max(0, Math.round(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function Resultado({ state, playerId, isDesktop, onNewRace, onLeave }: ResultadoProps) {
  const isFinished = state.phase === 'finished';
  const isHost = state.hostId === playerId;
  const gridCols = isDesktop ? '44px 1fr 80px 92px 112px' : '38px 1fr 66px 76px 98px';

  return (
    <div
      className="ui-layer"
      style={{
        background: 'rgba(8, 17, 24, 0.42)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: isDesktop ? 24 : 12
      }}
    >
      <div
        role="region"
        aria-label={isFinished ? 'Classificação final' : 'Classificação parcial'}
        className="glass-panel result-panel"
        style={{ width: isDesktop ? 640 : 'min(580px, calc(100vw - 24px))', padding: 0, overflow: 'hidden' }}
      >
        <div style={{ padding: isDesktop ? '18px 20px' : '12px 14px', borderBottom: '1px solid rgba(255, 255, 255, 0.14)' }}>
          <div style={{ fontSize: isDesktop ? 18 : 15, fontWeight: 700 }}>
            {isFinished ? 'Classificação final' : 'Classificação parcial'}
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: gridCols,
            gap: 8,
            padding: isDesktop ? '10px 20px 8px' : '7px 14px 6px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.12)',
            fontSize: 12,
            fontWeight: 600,
            color: '#c4d5e2'
          }}
        >
          <span>Pos.</span>
          <span>Velejador</span>
          <span style={{ textAlign: 'right' }}>Tempo</span>
          <span style={{ textAlign: 'right' }}>Penalidade</span>
          <span style={{ textAlign: 'right' }}>Total</span>
        </div>

        <div style={{ flex: 1, minHeight: 0, maxHeight: isDesktop ? 360 : 170, overflowY: 'auto' }}>
          {state.ranking.map((r) => {
            const isMe = r.id === playerId;
            const totalText = r.finished
              ? formatRaceTime(r.correctedTimeSeconds)
              : (r.dnf || isFinished ? 'Não concluiu' : 'Na água');
            const isDnf = totalText === 'Não concluiu';

            return (
              <div
                key={r.id}
                className="tabular"
                style={{
                  display: 'grid',
                  gridTemplateColumns: gridCols,
                  alignItems: 'center',
                  gap: 8,
                  padding: isDesktop ? '10px 20px' : '7px 14px',
                  background: isMe ? 'rgba(255, 255, 255, 0.09)' : 'transparent',
                  borderBottom: '1px solid rgba(255, 255, 255, 0.07)',
                  fontSize: isDesktop ? 14 : 13
                }}
              >
                <span style={{ fontWeight: isMe ? 700 : 600, color: isMe ? '#ff8243' : '#c4d5e2' }}>{r.position}º</span>
                <span style={{ fontWeight: isMe ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.nick}</span>
                  {r.isBot && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: 'rgba(196, 213, 226, 0.14)',
                        color: '#9db4c6',
                        flexShrink: 0
                      }}
                    >
                      BOT
                    </span>
                  )}
                </span>
                <span style={{ textAlign: 'right', color: '#c4d5e2' }}>{formatRaceTime(r.rawTimeSeconds)}</span>
                <span style={{ textAlign: 'right', fontWeight: r.penaltySeconds > 0 ? 600 : 400, color: r.penaltySeconds > 0 ? '#ffb3a7' : '#c4d5e2' }}>
                  {r.penaltySeconds > 0 ? `+${r.penaltySeconds}s` : '—'}
                </span>
                <span style={{ textAlign: 'right', fontWeight: r.finished ? 700 : 600, color: isDnf ? '#ffb3a7' : (r.finished ? '#f3f6f8' : '#c4d5e2') }}>
                  {totalText}
                </span>
              </div>
            );
          })}
        </div>

        <div
          style={{
            padding: isDesktop ? '14px 20px' : '10px 14px',
            borderTop: '1px solid rgba(255, 255, 255, 0.14)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10
          }}
        >
          <button type="button" onClick={onLeave} className="btn btn-secondary">
            Sair da sala
          </button>
          {isFinished && isHost && (
            <button type="button" onClick={onNewRace} className="btn btn-primary">
              Nova regata
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
