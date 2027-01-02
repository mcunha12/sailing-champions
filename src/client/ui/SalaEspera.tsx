import { useState } from 'react';
import { MAX_PLAYERS, type CourseId, type RoomStateSnapshot } from '../../shared/protocol.ts';
import { CourseSelector } from './CourseSelector.tsx';

interface SalaEsperaProps {
  state: RoomStateSnapshot;
  playerId: string;
  hostTransferredNotice: boolean;
  isDesktop: boolean;
  onSelectCourse: (courseId: CourseId) => void;
  onToggleReady: () => void;
  onForceInit: () => void;
  onLeave: () => void;
}

export function SalaEspera({
  state,
  playerId,
  hostTransferredNotice,
  isDesktop,
  onSelectCourse,
  onToggleReady,
  onForceInit,
  onLeave
}: SalaEsperaProps) {
  const [copied, setCopied] = useState(false);

  const me = state.players.find((p) => p.id === playerId);
  const isHost = state.hostId === playerId;
  const isFull = state.players.length >= MAX_PLAYERS;

  function handleCopyCode(): void {
    const shareUrl = `${window.location.origin}/?sala=${state.code}`;
    void navigator.clipboard?.writeText(shareUrl).catch(() => navigator.clipboard?.writeText(state.code));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="left-overlay">
      <div className="glass-panel" style={{ width: isDesktop ? 400 : 340, padding: 0, overflow: 'hidden' }}>
        {hostTransferredNotice && (
          <div
            role="status"
            style={{
              background: 'rgba(134, 235, 176, 0.14)',
              borderBottom: '1px solid rgba(134, 235, 176, 0.28)',
              padding: '9px 18px',
              fontSize: 13,
              fontWeight: 600,
              color: '#86ebb0'
            }}
          >
            Você agora é o Host
          </div>
        )}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.14)'
          }}
        >
          <div>
            <div className="tabular" style={{ fontSize: 17, fontWeight: 700, letterSpacing: '0.06em' }}>
              SALA {state.code}
            </div>
            <div className="tabular" style={{ fontSize: 13, color: '#c4d5e2', marginTop: 2 }}>
              {state.players.length} / {MAX_PLAYERS}
              {!isFull && (
                <span style={{ color: '#8ba4b8', fontSize: 11, marginLeft: 6 }}>
                  (+{MAX_PLAYERS - state.players.length} bots na largada)
                </span>
              )}
            </div>
          </div>

          {!isFull && (
            <button type="button" onClick={handleCopyCode} className="btn btn-secondary" style={{ minHeight: 40, padding: '0 12px', fontSize: 13 }}>
              <span aria-hidden="true" className="ms-icon" style={{ fontSize: 17, color: copied ? '#86ebb0' : '#f3f6f8' }}>
                {copied ? 'check' : 'content_copy'}
              </span>
              <span>{copied ? 'Copiado' : 'Copiar código'}</span>
            </button>
          )}
        </div>

        <div style={{ padding: '10px 16px 6px', borderBottom: '1px solid rgba(255, 255, 255, 0.10)' }}>
          <CourseSelector
            value={state.courseId}
            onChange={isHost ? onSelectCourse : undefined}
            readOnly={!isHost}
            compact
          />
        </div>

        <div style={{ flex: 1, minHeight: 80, maxHeight: isDesktop ? 210 : 110, overflowY: 'auto', padding: '8px 12px' }}>
          {state.players.map((p) => {
            const isMe = p.id === playerId;
            return (
              <div
                key={p.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: isMe ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
                  fontSize: 14
                }}
              >
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                  <span style={{ fontWeight: isMe ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.nick}
                  </span>
                  {p.isHost && <span style={{ fontSize: 12, color: '#c4d5e2' }}>(Host)</span>}
                </div>
                <span style={{ fontSize: 13, fontWeight: 600, color: '#86ebb0' }}>
                  {p.ready ? 'Pronto' : ''}
                </span>
              </div>
            );
          })}
        </div>

        <div style={{ padding: '14px 20px 18px', borderTop: '1px solid rgba(255, 255, 255, 0.14)', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {isDesktop && (
            <div style={{ fontSize: 12, color: '#c4d5e2', textAlign: 'center' }}>
              ← → Leme · ↑ ↓ Vela · E Q Bolina · Arraste Câmera
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={onToggleReady}
              className={`btn ${me?.ready ? 'btn-secondary' : 'btn-primary'}`}
              style={{ flex: 1 }}
            >
              {me?.ready ? 'Não estou pronto' : 'Pronto'}
            </button>

            {isHost ? (
              <button type="button" onClick={onForceInit} className="btn btn-secondary" style={{ flex: 1 }}>
                Forçar largada
              </button>
            ) : (
              <button type="button" onClick={onLeave} className="btn btn-ghost">
                Sair da sala
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
