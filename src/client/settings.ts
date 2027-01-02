export type SpeedUnit = 'kn' | 'kmh';
export type GraphicsQuality = 'high' | 'balanced' | 'low';
export type ShakeIntensity = 'normal' | 'subtle' | 'off';

export interface GameSettings {
  speedUnit: SpeedUnit;
  graphicsQuality: GraphicsQuality;
  cameraShake: ShakeIntensity;
}

const STORAGE_KEY = 'sailing_champions_settings_v1';

export const MS_TO_KTS = 1.94384449;
export const MS_TO_KMH = 3.6;
export const KTS_TO_KMH = 1.852;

function detectDefaultQuality(): GraphicsQuality {
  if (typeof window === 'undefined') return 'high';
  const isTouch =
    window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  const maxDim = Math.max(window.innerWidth, window.innerHeight);
  if (!isTouch && maxDim >= 1024) return 'high';
  return 'balanced';
}

export function getDefaultSettings(): GameSettings {
  return {
    speedUnit: 'kn',
    graphicsQuality: detectDefaultQuality(),
    cameraShake: 'normal',
  };
}

export function loadSettings(): GameSettings {
  const defaults = getDefaultSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      speedUnit: parsed.speedUnit === 'kmh' ? 'kmh' : 'kn',
      graphicsQuality:
        parsed.graphicsQuality === 'high' ||
        parsed.graphicsQuality === 'balanced' ||
        parsed.graphicsQuality === 'low'
          ? parsed.graphicsQuality
          : defaults.graphicsQuality,
      cameraShake:
        parsed.cameraShake === 'normal' ||
        parsed.cameraShake === 'subtle' ||
        parsed.cameraShake === 'off'
          ? parsed.cameraShake
          : 'normal',
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(settings: GameSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignora erro de quota/privacidade
  }
}

export function convertBoatSpeed(speedMs: number, unit: SpeedUnit): number {
  const safe = Math.max(0, speedMs);
  return unit === 'kn' ? safe * MS_TO_KTS : safe * MS_TO_KMH;
}

export function convertWindSpeed(windKts: number, unit: SpeedUnit): number {
  const safe = Math.max(0, windKts);
  return unit === 'kn' ? safe : safe * KTS_TO_KMH;
}

export function getSpeedUnitLabel(unit: SpeedUnit): string {
  return unit === 'kn' ? 'KN' : 'KM/H';
}

export function getSecondarySpeedUnit(unit: SpeedUnit): SpeedUnit {
  return unit === 'kn' ? 'kmh' : 'kn';
}

export function getShakeMultiplier(intensity: ShakeIntensity): number {
  if (intensity === 'off') return 0;
  if (intensity === 'subtle') return 0.45;
  return 1.0;
}

export function getMaxDprForQuality(quality: GraphicsQuality): number {
  if (quality === 'high') return 2.0;
  if (quality === 'balanced') return 1.5;
  return 1.0;
}

export type SailingMode = 'casual' | 'simulation';

export interface BoatCustomizationPrefs {
  sailLetters: string;
  sailNumber: string;
  hullColor: string;
  sailingMode: SailingMode;
}

export const HULL_COLOR_PRESETS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#ffffff', label: 'Branco clássico' },
  { hex: '#2979c8', label: 'Azul naval' },
  { hex: '#d93b3b', label: 'Vermelho regata' },
  { hex: '#209c72', label: 'Verde esmeralda' },
  { hex: '#f29422', label: 'Laranja solar' },
  { hex: '#435366', label: 'Grafite' }
];

const BOAT_CUSTOM_KEY = 'sailing_champions_boat_v1';

export function getDefaultBoatCustomization(): BoatCustomizationPrefs {
  return {
    sailLetters: 'BRA',
    sailNumber: '4166',
    hullColor: '#ffffff',
    sailingMode: 'casual'
  };
}

export function loadBoatCustomization(): BoatCustomizationPrefs {
  const def = getDefaultBoatCustomization();
  if (typeof window === 'undefined') return def;
  try {
    const raw = window.localStorage.getItem(BOAT_CUSTOM_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<BoatCustomizationPrefs>;
    const letters = (parsed.sailLetters ?? def.sailLetters).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
    const num = (parsed.sailNumber ?? def.sailNumber).replace(/[^0-9]/g, '').slice(0, 4);
    const color = typeof parsed.hullColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.hullColor)
      ? parsed.hullColor
      : def.hullColor;
    const sailingMode: SailingMode = parsed.sailingMode === 'simulation' ? 'simulation' : 'casual';
    return {
      sailLetters: letters.length >= 2 ? letters : def.sailLetters,
      sailNumber: num.length >= 1 ? num : def.sailNumber,
      hullColor: color,
      sailingMode
    };
  } catch {
    return def;
  }
}

export function saveBoatCustomization(custom: BoatCustomizationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BOAT_CUSTOM_KEY, JSON.stringify(custom));
  } catch {
    // Ignore storage error
  }
}
