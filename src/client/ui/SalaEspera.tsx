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
      <div className="glass-panel lobby-panel" style={{ width: isDesktop ? 400 : undefined }}>
        {hostTransferredNotice && (
          <div role="status" className="lobby-host-notice">
            Você agora é o Host
          </div>
        )}

        <div className="lobby-body">
          <div className="lobby-course-col">
            <div className="lobby-header lobby-header--desktop">
              <div>
                <div className="tabular lobby-code-title">SALA {state.code}</div>
                <div className="tabular lobby-count">
                  {state.players.length} / {MAX_PLAYERS}
                  {!isFull && (
                    <span className="lobby-bots-hint">
                      (+{MAX_PLAYERS - state.players.length} bots na largada)
                    </span>
                  )}
                </div>
              </div>

              {!isFull && (
                <button type="button" onClick={handleCopyCode} className="btn btn-secondary lobby-copy-btn">
                  <span aria-hidden="true" className="ms-icon" style={{ fontSize: 16, color: copied ? '#86ebb0' : '#f3f6f8' }}>
                    {copied ? 'check' : 'content_copy'}
                  </span>
                  <span>{copied ? 'Copiado' : 'Copiar código'}</span>
                </button>
              )}
            </div>

            <div className="lobby-course-wrap">
              <CourseSelector
                value={state.courseId}
                onChange={isHost ? onSelectCourse : undefined}
                readOnly={!isHost}
                compact
              />
            </div>
          </div>

          <div className="lobby-players-col">
            <div className="lobby-header lobby-header--compact">
              <div>
                <div className="tabular lobby-code-title">SALA {state.code}</div>
                <div className="tabular lobby-count">
                  {state.players.length}/{MAX_PLAYERS}
                  {!isFull && <span className="lobby-bots-hint">+{MAX_PLAYERS - state.players.length} bots</span>}
                </div>
              </div>

              {!isFull && (
                <button type="button" onClick={handleCopyCode} className="btn btn-secondary lobby-copy-btn">
                  <span aria-hidden="true" className="ms-icon" style={{ fontSize: 15, color: copied ? '#86ebb0' : '#f3f6f8' }}>
                    {copied ? 'check' : 'content_copy'}
                  </span>
                  <span>{copied ? 'Copiado' : 'Copiar'}</span>
                </button>
              )}
            </div>

            <div className="lobby-players-list">
              {state.players.map((p) => {
                const isMe = p.id === playerId;
                return (
                  <div
                    key={p.id}
                    className={`lobby-player-row${isMe ? ' is-me' : ''}`}
                  >
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>
                      <span style={{ fontWeight: isMe ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.nick}
                      </span>
                      {p.isHost && <span style={{ fontSize: 11, color: '#c4d5e2' }}>(Host)</span>}
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#86ebb0' }}>
                      {p.ready ? 'Pronto' : ''}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="lobby-footer">
              {isDesktop && (
                <div className="lobby-keys-hint">
                  ← → Leme · ↑ ↓ Vela · E Q Bolina · Arraste Câmera
                </div>
              )}

              <div className="lobby-actions">
                <button
                  type="button"
                  onClick={onToggleReady}
                  className={`btn ${me?.ready ? 'btn-secondary' : 'btn-primary'}`}
                  style={{ flex: 1 }}
                >
                  {me?.ready ? 'Não pronto' : 'Pronto'}
                </button>

                {isHost ? (
                  <button type="button" onClick={onForceInit} className="btn btn-secondary" style={{ flex: 1 }}>
                    Forçar largada
                  </button>
                ) : (
                  <button type="button" onClick={onLeave} className="btn btn-ghost">
                    Sair
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
