import { useCallback, useEffect, useRef, useState } from 'react';
import type { PenaltyReason, PublicRoomSummary, RoomStateSnapshot } from '../shared/protocol.ts';
import { GameNetClient, type ConnectionStatus } from './net/client.ts';
import { SceneEngine } from './scene/SceneEngine.ts';
import { Entrada } from './ui/Entrada.tsx';
import { SalaEspera } from './ui/SalaEspera.tsx';
import { RegataHud, type ActiveKeyIndicators } from './ui/RegataHud.tsx';
import { Resultado } from './ui/Resultado.tsx';
import { SettingsModal } from './ui/SettingsModal.tsx';
import { OnboardingModal } from './ui/OnboardingModal.tsx';
import {
  loadBoatCustomization,
  loadSettings,
  saveBoatCustomization,
  saveSettings,
  type BoatCustomizationPrefs,
  type GameSettings
} from './settings.ts';
import { useFullscreen } from './utils/fullscreen.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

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
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [menuPingMs, setMenuPingMs] = useState<number | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [boatCustom, setBoatCustom] = useState<BoatCustomizationPrefs>(() => loadBoatCustomization());
  const [autoTacking, setAutoTacking] = useState(false);
  const isCasualMode = boatCustom.sailingMode === 'casual';
  const [pendingEntry, setPendingEntry] = useState<
    { kind: 'create'; nick: string } | { kind: 'join'; nick: string; code: string } | null
  >(null);
  const fullscreen = useFullscreen();

  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight
  }));

  const keysRef = useRef<Set<string>>(new Set());
  const touchSteerRef = useRef<-1 | 0 | 1>(0);
  const touchSheetRef = useRef<-1 | 0 | 1>(0);
  const [touchUi, setTouchUi] = useState<{ steer: number; sheet: number }>({
    steer: 0,
    sheet: 0
  });
  const [activeKeys, setActiveKeys] = useState<ActiveKeyIndicators>({
    left: false,
    right: false,
    sheetOut: false,
    sheetIn: false
  });

  const playerIdRef = useRef<string | null>(null);
  playerIdRef.current = playerId;

  // Mount 3D WebGL scene once.
  useEffect(() => {
    const el = sceneContainerRef.current;
    if (!el) return;
    const engine = new SceneEngine(el);
    engine.setLocalPoseCallback((pose) => {
      netRef.current?.sendBoatPose(pose);
    });
    engine.setAutoTackCallback((active) => {
      setAutoTacking(active);
    });
    engineRef.current = engine;
    return () => {
      engine.setLocalPoseCallback(null);
      engine.setAutoTackCallback(null);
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

  // Capture native PWA install prompt when available (Chrome/Android/Edge).
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPwa = useCallback(async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    try {
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') setInstallPrompt(null);
    } catch {
      setInstallPrompt(null);
    }
  }, [installPrompt]);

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
      },
      onPingUpdate(rtt, clockOffsetMs) {
        setPingMs(rtt);
        engineRef.current?.setClockOffset(clockOffsetMs);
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

  // Sync persisted user settings to 3D scene.
  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  const handleSettingsChange = useCallback((next: GameSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const handleBoatCustomChange = useCallback((next: BoatCustomizationPrefs) => {
    setBoatCustom(next);
    saveBoatCustomization(next);
  }, []);

  useEffect(() => {
    engineRef.current?.setAutoTrim(isCasualMode);
  }, [isCasualMode]);

  useEffect(() => {
    const letters = boatCustom.sailLetters.length >= 2 ? boatCustom.sailLetters : 'BRA';
    const num = boatCustom.sailNumber.length >= 1 ? boatCustom.sailNumber : '4166';
    engineRef.current?.setIdleBoatCustomization(`${letters} ${num}`, boatCustom.hullColor);
  }, [boatCustom]);

  const refreshPublicRooms = useCallback(async () => {
    const client = netRef.current;
    if (!client) return;
    setLoadingRooms(true);
    const res = await client.fetchPublicRooms();
    setPublicRooms(res.rooms);
    setMenuPingMs(res.pingMs);
    setLoadingRooms(false);
  }, []);

  const isInEntry = !roomState || !playerId;
  useEffect(() => {
    if (!isInEntry) return;
    void refreshPublicRooms();
    const timer = window.setInterval(() => {
      void refreshPublicRooms();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isInEntry, refreshPublicRooms]);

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

    const inputPayload = { steer, sheet, daggerDelta };
    engineRef.current?.setLocalInput(inputPayload);
    netRef.current?.sendInput(inputPayload);
  }, []);

  // Keyboard bindings for rudder, sail trim & daggerboard during pre_start & racing.
  const isOnWater = roomState !== null && (roomState.phase === 'pre_start' || roomState.phase === 'racing');

  useEffect(() => {
    if (!isOnWater) {
      keysRef.current.clear();
      setActiveKeys({ left: false, right: false, sheetOut: false, sheetIn: false });
      return;
    }

    const syncActiveKeys = () => {
      const k = keysRef.current;
      setActiveKeys({
        left: k.has('ArrowLeft'),
        right: k.has('ArrowRight'),
        sheetOut: k.has('ArrowUp'),
        sheetIn: k.has('ArrowDown')
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;
      keysRef.current.add(e.code);
      syncActiveKeys();

      if (e.code === 'KeyE') {
        if (!isCasualMode) sendCurrentInput(-1); // Raise daggerboard (toward 0%)
      } else if (e.code === 'KeyQ') {
        if (!isCasualMode) sendCurrentInput(1); // Lower daggerboard (toward 100%)
      } else if (e.code === 'KeyT') {
        if (isCasualMode) engineRef.current?.triggerAutoTack();
      } else {
        sendCurrentInput(0);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
      syncActiveKeys();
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

  const isInRaceHud = !mustLockPortrait && roomState !== null && playerId !== null && roomState.phase !== 'lobby' && !showResults;

  return (
    <>
      <div ref={sceneContainerRef} className="scene-root" />

      {!isInRaceHud && !mustLockPortrait && (
        <div className="sc-top-utility-bar">
          {installPrompt && (
            <button
              type="button"
              className="sc-icon-btn sc-install-btn ui-interactive"
              onClick={() => void handleInstallPwa()}
              aria-label="Instalar aplicativo"
              title="Instalar aplicativo"
            >
              <span className="material-symbols-outlined">download</span>
              <span style={{ fontSize: 12, fontWeight: 700, paddingRight: 4 }}>Instalar</span>
            </button>
          )}
          <button
            type="button"
            className="sc-icon-btn ui-interactive"
            onClick={() => void fullscreen.toggleFullscreen()}
            aria-label={fullscreen.isFullscreen ? 'Sair da tela cheia' : 'Entrar em tela cheia'}
            title={fullscreen.isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          >
            <span className="material-symbols-outlined">
              {fullscreen.isFullscreen ? 'fullscreen_exit' : 'fullscreen'}
            </span>
          </button>
          <button
            type="button"
            className="sc-icon-btn ui-interactive"
            onClick={() => setSettingsOpen(true)}
            aria-label="Abrir configurações"
            title="Configurações"
          >
            <span className="material-symbols-outlined">settings</span>
          </button>
        </div>
      )}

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
          publicRooms={publicRooms}
          pingMs={menuPingMs}
          loadingRooms={loadingRooms}
          boatCustom={boatCustom}
          onChangeBoatCustom={handleBoatCustomChange}
          onRefreshRooms={() => void refreshPublicRooms()}
          onCreateRoom={(nick) => {
            engineRef.current?.unlockAudio();
            setPendingEntry({ kind: 'create', nick });
          }}
          onJoinRoom={(nick, code) => {
            engineRef.current?.unlockAudio();
            setPendingEntry({ kind: 'join', nick, code });
          }}
          onClearError={() => setError(null)}
        />
      ) : roomState.phase === 'lobby' ? (
        <SalaEspera
          state={roomState}
          playerId={playerId}
          hostTransferredNotice={hostTransferredNotice}
          isDesktop={isDesktop}
          onSelectCourse={(courseId) => {
            netRef.current?.send({ type: 'set_course', courseId });
          }}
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
          roomState={roomState}
          myId={playerId}
          myBoat={myBoat}
          isDesktop={isDesktop}
          settings={settings}
          isFullscreen={fullscreen.isFullscreen}
          activeKeys={activeKeys}
          touchUi={touchUi}
          disconnected={connectionStatus !== 'connected'}
          pingMs={pingMs}
          activeToast={activeToast}
          sailingMode={boatCustom.sailingMode}
          autoTacking={autoTacking}
          onTriggerAutoTack={() => engineRef.current?.triggerAutoTack()}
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
          onToggleFullscreen={() => void fullscreen.toggleFullscreen()}
          onOpenSettings={() => setSettingsOpen(true)}
          onResetCamera={() => engineRef.current?.resetCameraBehindBoat()}
          onRetryReconnect={() => netRef.current?.retryReconnect()}
          onLeave={handleLeave}
        />
      )}

      {fullscreen.iosHintVisible && (
        <div className="sc-ios-hint ui-interactive" role="status">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <span>
              No Safari do iOS, toque em <strong>Compartilhar</strong> e depois em{' '}
              <strong>Adicionar à Tela de Início</strong> para jogar em tela cheia.
            </span>
            <button
              type="button"
              onClick={fullscreen.dismissIosHint}
              aria-label="Fechar aviso"
              style={{
                background: 'transparent',
                border: 'none',
                color: '#c4d5e2',
                cursor: 'pointer',
                padding: 2,
                display: 'inline-flex'
              }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 18 }}>close</span>
            </button>
          </div>
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        onChange={handleSettingsChange}
        onClose={() => setSettingsOpen(false)}
      />

      <OnboardingModal
        open={pendingEntry !== null}
        nick={pendingEntry?.nick ?? ''}
        isDesktop={isDesktop}
        onCancel={() => setPendingEntry(null)}
        onConfirm={() => {
          if (!pendingEntry) return;
          const action = pendingEntry;
          setPendingEntry(null);
          engineRef.current?.unlockAudio();
          const normalizedCustom = {
            sailLetters: boatCustom.sailLetters.length >= 2 ? boatCustom.sailLetters : 'BRA',
            sailNumber: boatCustom.sailNumber.length >= 1 ? boatCustom.sailNumber : '4166',
            hullColor: boatCustom.hullColor
          };
          if (action.kind === 'create') {
            netRef.current?.send({
              type: 'create_room',
              nick: action.nick,
              customization: normalizedCustom
            });
          } else {
            netRef.current?.send({
              type: 'join_room',
              nick: action.nick,
              code: action.code,
              customization: normalizedCustom
            });
          }
        }}
      />
    </>
  );
}
