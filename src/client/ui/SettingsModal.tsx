import React, { useEffect } from 'react';
import type { GameSettings, GraphicsQuality, ShakeIntensity, SpeedUnit } from '../settings.ts';

interface SettingsModalProps {
  open: boolean;
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onChange,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const setUnit = (speedUnit: SpeedUnit) => onChange({ ...settings, speedUnit });
  const setQuality = (graphicsQuality: GraphicsQuality) =>
    onChange({ ...settings, graphicsQuality });
  const setShake = (cameraShake: ShakeIntensity) => onChange({ ...settings, cameraShake });

  return (
    <div
      className="sc-modal-backdrop ui-interactive"
      role="dialog"
      aria-modal="true"
      aria-label="Configurações"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sc-modal-card ui-interactive">
        <div className="sc-modal-header">
          <div className="sc-modal-title-group">
            <span className="material-symbols-outlined sc-modal-icon">tune</span>
            <h2 className="sc-modal-title">Configurações</h2>
          </div>
          <button
            type="button"
            className="sc-icon-btn ui-interactive"
            onClick={onClose}
            aria-label="Fechar configurações"
          >
            <span className="material-symbols-outlined">close</span>
          </button>
        </div>

        <div className="sc-modal-body">
          <div className="sc-setting-row">
            <div className="sc-setting-info">
              <span className="sc-setting-label">Unidade de Velocidade e Vento</span>
              <span className="sc-setting-desc">
                Nós (KN) é o padrão da vela; a unidade secundária aparece menor no velocímetro.
              </span>
            </div>
            <div className="sc-segmented">
              <button
                type="button"
                className={`sc-seg-btn ${settings.speedUnit === 'kn' ? 'is-active' : ''}`}
                onClick={() => setUnit('kn')}
              >
                Nós (KN)
              </button>
              <button
                type="button"
                className={`sc-seg-btn ${settings.speedUnit === 'kmh' ? 'is-active' : ''}`}
                onClick={() => setUnit('kmh')}
              >
                KM/H
              </button>
            </div>
          </div>

          <div className="sc-setting-row">
            <div className="sc-setting-info">
              <span className="sc-setting-label">Qualidade Gráfica</span>
              <span className="sc-setting-desc">
                Escala nitidez (DPR), rastro fluido da água, sombras e bloom (Alto para PC, Equilibrado para celular flagship).
              </span>
            </div>
            <div className="sc-segmented">
              <button
                type="button"
                className={`sc-seg-btn ${settings.graphicsQuality === 'high' ? 'is-active' : ''}`}
                onClick={() => setQuality('high')}
              >
                Alto
              </button>
              <button
                type="button"
                className={`sc-seg-btn ${settings.graphicsQuality === 'balanced' ? 'is-active' : ''}`}
                onClick={() => setQuality('balanced')}
              >
                Equilibrado
              </button>
              <button
                type="button"
                className={`sc-seg-btn ${settings.graphicsQuality === 'low' ? 'is-active' : ''}`}
                onClick={() => setQuality('low')}
              >
                Desempenho
              </button>
            </div>
          </div>

          <div className="sc-setting-row">
            <div className="sc-setting-info">
              <span className="sc-setting-label">Vibração da Câmera (Shake)</span>
              <span className="sc-setting-desc">
                Sensação de impacto da proa nas ondas e curvas rápidas.
              </span>
            </div>
            <div className="sc-segmented">
              <button
                type="button"
                className={`sc-seg-btn ${settings.cameraShake === 'normal' ? 'is-active' : ''}`}
                onClick={() => setShake('normal')}
              >
                Normal
              </button>
              <button
                type="button"
                className={`sc-seg-btn ${settings.cameraShake === 'subtle' ? 'is-active' : ''}`}
                onClick={() => setShake('subtle')}
              >
                Suave
              </button>
              <button
                type="button"
                className={`sc-seg-btn ${settings.cameraShake === 'off' ? 'is-active' : ''}`}
                onClick={() => setShake('off')}
              >
                Desligado
              </button>
            </div>
          </div>
        </div>

        <div className="sc-modal-footer">
          <button type="button" className="sc-primary-btn ui-interactive" onClick={onClose}>
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
};
