export class SailingAudio {
  private ctx: AudioContext | null = null;
  private windGain: GainNode | null = null;
  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastHornMark = -1;
  private lastSlapMs = 0;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Subtle filtered white noise for ocean breeze + hydrodynamic hull water-rush.
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.25;
    }
    this.noiseBuffer = buffer;

    // 1. Ambient wind breeze
    const windNoise = ctx.createBufferSource();
    windNoise.buffer = buffer;
    windNoise.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 0.8;

    const windGain = ctx.createGain();
    windGain.gain.value = 0.025;

    windNoise.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(ctx.destination);
    windNoise.start();
    this.windGain = windGain;

    // 2. Hydrodynamic hull water-rush (pitch & volume track relative water speed + encounter frequency)
    const waterNoise = ctx.createBufferSource();
    waterNoise.buffer = buffer;
    waterNoise.loop = true;

    const waterFilter = ctx.createBiquadFilter();
    waterFilter.type = 'bandpass';
    waterFilter.frequency.value = 480;
    waterFilter.Q.value = 0.7;

    const waterGain = ctx.createGain();
    waterGain.gain.value = 0.002;

    waterNoise.connect(waterFilter);
    waterFilter.connect(waterGain);
    waterGain.connect(ctx.destination);
    waterNoise.start();
    this.waterFilter = waterFilter;
    this.waterGain = waterGain;
  }

  updateAmbience(windSpeedKts: number, boatSpeed: number, encounterIntensity = 0): void {
    if (!this.windGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    const targetWind = Math.min(0.08, 0.016 + (windSpeedKts / 22) * 0.038 + (boatSpeed / 6) * 0.02);
    this.windGain.gain.setTargetAtTime(targetWind, now, 0.2);

    if (this.waterGain && this.waterFilter) {
      const speedNorm = Math.max(0, Math.min(1.4, boatSpeed / 2.2));
      const targetWaterGain = Math.min(0.095, speedNorm * 0.045 + encounterIntensity * 0.028);
      const targetWaterFreq = 420 + speedNorm * 580 + encounterIntensity * 340;
      this.waterGain.gain.setTargetAtTime(targetWaterGain, now, 0.14);
      this.waterFilter.frequency.setTargetAtTime(targetWaterFreq, now, 0.14);
    }
  }

  /** Synthesizes a crisp fiberglass pram-bow wave slap ("thud" + short water splash). */
  playHullSlap(intensity: number): void {
    if (!this.ctx || !this.noiseBuffer || intensity < 0.10) return;
    const nowMs = performance.now();
    if (nowMs - this.lastSlapMs < 280) return;
    this.lastSlapMs = nowMs;

    const now = this.ctx.currentTime;
    const power = Math.min(1, intensity);

    // Low hollow hull thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118 + power * 36, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.11);
    oscGain.gain.setValueAtTime(0.055 * power, now);
    oscGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.12);
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);

    // Short crisp bow splash burst
    const splash = this.ctx.createBufferSource();
    splash.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 950;
    const splashGain = this.ctx.createGain();
    splashGain.gain.setValueAtTime(0.065 * power, now);
    splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    splash.connect(filter);
    filter.connect(splashGain);
    splashGain.connect(this.ctx.destination);
    splash.start(now, Math.random() * 0.8, 0.2);
  }

  checkStartHorn(countdownSeconds: number, isPreStart: boolean): void {
    if (!this.ctx || !isPreStart) {
      this.lastHornMark = -1;
      return;
    }
    const sec = Math.ceil(countdownSeconds);
    if ((sec === 60 || sec === 10 || sec === 0) && sec !== this.lastHornMark) {
      this.lastHornMark = sec;
      this.playHorn(sec === 0 ? 520 : 390, sec === 0 ? 0.65 : 0.30);
    }
  }

  private playHorn(freqHz: number, durationSec: number): void {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = freqHz;
    gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + durationSec);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + durationSec);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.windGain = null;
      this.waterGain = null;
      this.waterFilter = null;
      this.noiseBuffer = null;
    }
  }
}
