export class SailingAudio {
  private ctx: AudioContext | null = null;
  private windGain: GainNode | null = null;
  private lastHornMark = -1;

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AudioCtx = window.AudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Subtle filtered white noise for ocean breeze.
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.25;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.8;

    const gain = ctx.createGain();
    gain.gain.value = 0.03;

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start();
    this.windGain = gain;
  }

  updateAmbience(windSpeedKts: number, boatSpeed: number): void {
    if (!this.windGain || !this.ctx) return;
    const target = Math.min(0.085, 0.018 + (windSpeedKts / 22) * 0.04 + (boatSpeed / 6) * 0.025);
    this.windGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.2);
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
    }
  }
}
