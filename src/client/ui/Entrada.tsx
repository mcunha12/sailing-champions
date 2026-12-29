import { useState, type FormEvent } from 'react';

interface EntradaProps {
  initialCode: string;
  errorCode: string | null;
  errorMessage: string | null;
  onCreateRoom: (nick: string) => void;
  onJoinRoom: (nick: string, code: string) => void;
  onClearError: () => void;
}

export function Entrada({
  initialCode,
  errorCode,
  errorMessage,
  onCreateRoom,
  onJoinRoom,
  onClearError
}: EntradaProps) {
  const [nick, setNick] = useState('');
  const [code, setCode] = useState(initialCode);
  const [localError, setLocalError] = useState<{ field: 'nick' | 'code'; text: string } | null>(null);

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

  return (
    <div className="left-overlay">
      <div className="glass-panel">
        <h1 className="panel-title">Regata Optimist</h1>

        <div>
          <label htmlFor="entrada-nick" className="field-label">Nick</label>
          <input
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

        <form onSubmit={handleJoin} style={{ marginTop: 22 }}>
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
    </div>
  );
}
