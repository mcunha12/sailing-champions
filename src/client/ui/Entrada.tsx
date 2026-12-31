import { useRef, useState, type FormEvent } from 'react';
import type { PublicRoomSummary } from '../../shared/protocol.ts';

interface EntradaProps {
  initialCode: string;
  errorCode: string | null;
  errorMessage: string | null;
  publicRooms: PublicRoomSummary[];
  pingMs: number | null;
  loadingRooms: boolean;
  onRefreshRooms: () => void;
  onCreateRoom: (nick: string) => void;
  onJoinRoom: (nick: string, code: string) => void;
  onClearError: () => void;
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
  onRefreshRooms,
  onCreateRoom,
  onJoinRoom,
  onClearError
}: EntradaProps) {
  const [nick, setNick] = useState('');
  const [code, setCode] = useState(initialCode);
  const [localError, setLocalError] = useState<{ field: 'nick' | 'code'; text: string } | null>(null);
  const nickInputRef = useRef<HTMLInputElement | null>(null);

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
      setLocalError({ field: 'code', text: 'Sala não encontrada' });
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
    <div className="left-overlay entry-layout">
      <div className="glass-panel">
        <h1 className="panel-title">Regata Optimist</h1>

        <div>
          <label htmlFor="entrada-nick" className="field-label">Nick</label>
          <input
            ref={nickInputRef}
            id="entrada-nick"
            type="text"
            maxLength={16}
            value={nick}
            onChange={(e) => {
              setNick(e.target.value);
              setLocalError(null);
              onClearError();
            }}
            className={`text-input${nickError ? ' error' : ''}`}
            autoComplete="off"
          />
          {nickError && <div className="field-error">{nickError}</div>}
        </div>

        <button
          type="button"
          onClick={handleCreate}
          className="btn btn-primary"
          style={{ width: '100%', marginTop: 14 }}
        >
          Criar sala
        </button>

        <form onSubmit={handleJoin} style={{ marginTop: 20 }}>
          <label htmlFor="entrada-codigo" className="field-label">Código da sala</label>
          <div style={{ display: 'flex', gap: 10 }}>
            <input
              id="entrada-codigo"
              type="text"
              maxLength={4}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                setLocalError(null);
                onClearError();
              }}
              className={`text-input code-input tabular${codeError ? ' error' : ''}`}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-secondary" style={{ flex: 1 }}>
              Entrar na sala
            </button>
          </div>
          {codeError && <div className="field-error">{codeError}</div>}
        </form>
      </div>

      {/* Lista de salas públicas abertas com indicador de ping */}
      <div className="glass-panel rooms-panel">
        <div className="rooms-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <h2 className="rooms-title">Salas abertas</h2>
            <span className="rooms-count tabular">{publicRooms.length}</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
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
              <span className="material-symbols-outlined" style={{ fontSize: 18 }}>
                refresh
              </span>
            </button>
          </div>
        </div>

        <div className="rooms-list">
          {publicRooms.length === 0 ? (
            <div className="rooms-empty">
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
      </div>
    </div>
  );
}
