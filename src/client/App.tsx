import { useCallback, useEffect, useRef, useState } from 'react';
import type { PenaltyReason, RoomStateSnapshot } from '../shared/protocol.ts';
import { GameNetClient, type ConnectionStatus } from './net/client.ts';
import { SceneEngine, type LookDirection } from './scene/SceneEngine.ts';
import { Entrada } from './ui/Entrada.tsx';
import { SalaEspera } from './ui/SalaEspera.tsx';
import { RegataHud } from './ui/RegataHud.tsx';
import { Resultado } from './ui/Resultado.tsx';

function readInitialInviteCode(): string {
  const params = new URLSearchParams(window.location.search);
  return (params.get('sala') ?? '').trim().toUpperCase().slice(0, 4);
}

export function App() {
  const sceneContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const netRef = useRef<GameNetClient | null>(null);

  const [playerId, setPlayerId] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<RoomStateSnapshot | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('connected');
  const [activeToast, setActiveToast] = useState<PenaltyReason | null>(null);
  const [hostTransferredNotice, setHostTransferredNotice] = useState(false);

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight
  }));

  const keysRef = useRef<Set<string>>(new Set());
  const touchSteerRef = useRef<-1 | 0 | 1>(0);
  const touchSheetRef = useRef<-1 | 0 | 1>(0);
  const touchLookRef = useRef<LookDirection>('forward');
  const [touchUi, setTouchUi] = useState<{ steer: number; sheet: number; look: LookDirection }>({
    steer: 0,
    sheet: 0,
    look: 'forward'
  });

  const playerIdRef = useRef<string | null>(null);
  playerIdRef.current = playerId;

  // Mount 3D WebGL scene once.
  useEffect(() => {
    const el = sceneContainerRef.current;
    if (!el) return;
    const engine = new SceneEngine(el);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Track viewport size & orientation.
  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Connect WebSocket client.
  useEffect(() => {
    let toastTimeout: number | null = null;
    const client = new GameNetClient({
      onWelcome(id, state) {
        setPlayerId(id);
        setRoomState(state);
        setError(null);
      },
      onState(state) {
        setRoomState(state);
      },
      onPenalty(event) {
        if (event.playerId !== playerIdRef.current) return;
        setActiveToast(event.reason);
        if (toastTimeout !== null) window.clearTimeout(toastTimeout);
        toastTimeout = window.setTimeout(() => setActiveToast(null), 3000);
      },
      onHostTransferred(newHostId) {
        if (newHostId === playerIdRef.current) {
          setHostTransferredNotice(true);
        }
      },
      onError(code, message) {
        setError({ code, message });
      },
      onConnectionStatus(status) {
        setConnectionStatus(status);
      }
    });
    netRef.current = client;
    client.connect();

    return () => {
      if (toastTimeout !== null) window.clearTimeout(toastTimeout);
      client.dispose();
      netRef.current = null;
    };
  }, []);

  // Push latest room snapshot to 3D scene.
  useEffect(() => {
    engineRef.current?.syncRoomState(roomState, playerId);
  }, [roomState, playerId]);

  const sendCurrentInput = useCallback((daggerDelta: -1 | 0 | 1 = 0) => {
    const keys = keysRef.current;
    let steer: -1 | 0 | 1 = touchSteerRef.current;
    if (steer === 0) {
      const left = keys.has('ArrowLeft');
      const right = keys.has('ArrowRight');
      if (left && !right) steer = -1;
      else if (right && !left) steer = 1;
    }

    // Up = folgar vela (-1), Down = apertar/caçar vela (+1).
    let sheet: -1 | 0 | 1 = touchSheetRef.current;
    if (sheet === 0) {
      const ease = keys.has('ArrowUp');
      const pull = keys.has('ArrowDown');
      if (ease && !pull) sheet = -1;
      else if (pull && !ease) sheet = 1;
    }

    let look: LookDirection = touchLookRef.current;
    if (look === 'forward') {
      if (keys.has('KeyA')) look = 'left';
      else if (keys.has('KeyD')) look = 'right';
      else if (keys.has('KeyS') || keys.has('Space')) look = 'back';
    }
    engineRef.current?.setLookDirection(look);
    netRef.current?.sendInput({ steer, sheet, daggerDelta });
  }, []);

  // Keyboard bindings for all 9 commands during pre_start & racing.
  const isOnWater = roomState !== null && (roomState.phase === 'pre_start' || roomState.phase === 'racing');

  useEffect(() => {
    if (!isOnWater) {
      keysRef.current.clear();
      engineRef.current?.setLookDirection('forward');
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;
      keysRef.current.add(e.code);

      if (e.code === 'KeyE') {
        sendCurrentInput(-1); // Raise daggerboard (toward 0%)
      } else if (e.code === 'KeyQ') {
        sendCurrentInput(1); // Lower daggerboard (toward 100%)
      } else {
        sendCurrentInput(0);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      sendCurrentInput(0);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    const heartbeat = window.setInterval(() => sendCurrentInput(0), 66);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.clearInterval(heartbeat);
    };
  }, [isOnWater, sendCurrentInput]);

  const isDesktop = viewport.w >= 1024;
  const isMobilePortrait = !isDesktop && viewport.h > viewport.w;
  const myBoat = roomState?.boats.find((b) => b.id === playerId) ?? null;
  const showResults = roomState !== null && (roomState.phase === 'finished' || Boolean(myBoat?.finished));
  const mustLockPortrait = isMobilePortrait && roomState !== null && roomState.phase !== 'lobby';

  const handleLeave = () => {
    netRef.current?.send({ type: 'leave_room' });
    netRef.current?.clearSession();
    setRoomState(null);
    setPlayerId(null);
    setHostTransferredNotice(false);
    setActiveToast(null);
  };

  return (
    <>
      <div ref={sceneContainerRef} className="scene-root" />

      {mustLockPortrait ? (
        <div className="portrait-lock">
          <span aria-hidden="true" className="ms-icon" style={{ fontSize: 48, color: '#ff8243' }}>screen_rotation</span>
          <div style={{ fontSize: 18, fontWeight: 600, maxWidth: 260 }}>Gire o aparelho para o modo paisagem</div>
        </div>
      ) : !roomState || !playerId ? (
        <Entrada
          initialCode={readInitialInviteCode()}
          errorCode={error?.code ?? null}
          errorMessage={error?.message ?? null}
          onCreateRoom={(nick) => {
            engineRef.current?.unlockAudio();
            netRef.current?.send({ type: 'create_room', nick });
          }}
          onJoinRoom={(nick, code) => {
            engineRef.current?.unlockAudio();
            netRef.current?.send({ type: 'join_room', nick, code });
          }}
          onClearError={() => setError(null)}
        />
      ) : roomState.phase === 'lobby' ? (
        <SalaEspera
          state={roomState}
          playerId={playerId}
          hostTransferredNotice={hostTransferredNotice}
          isDesktop={isDesktop}
          onToggleReady={() => {
            engineRef.current?.unlockAudio();
            netRef.current?.send({ type: 'toggle_ready' });
          }}
          onForceInit={() => {
            engineRef.current?.unlockAudio();
            netRef.current?.send({ type: 'force_init' });
          }}
          onLeave={handleLeave}
        />
      ) : showResults ? (
        <Resultado
          state={roomState}
          playerId={playerId}
          isDesktop={isDesktop}
          onNewRace={() => netRef.current?.send({ type: 'new_race' })}
          onLeave={handleLeave}
        />
      ) : (
        <RegataHud
          state={roomState}
          playerId={playerId}
          isDesktop={isDesktop}
          connectionStatus={connectionStatus}
          activeToast={activeToast}
          touchState={touchUi}
          onTouchSteer={(val) => {
            touchSteerRef.current = val;
            setTouchUi((u) => ({ ...u, steer: val }));
            sendCurrentInput(0);
          }}
          onTouchSheet={(val) => {
            touchSheetRef.current = val;
            setTouchUi((u) => ({ ...u, sheet: val }));
            sendCurrentInput(0);
          }}
          onTouchDagger={(delta) => sendCurrentInput(delta)}
          onTouchLook={(dir) => {
            touchLookRef.current = dir;
            setTouchUi((u) => ({ ...u, look: dir }));
            sendCurrentInput(0);
          }}
          onRetryReconnect={() => netRef.current?.retryReconnect()}
          onLeave={handleLeave}
        />
      )}
    </>
  );
}
