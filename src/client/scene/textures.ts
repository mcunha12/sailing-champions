import { DynamicTexture, Scene } from '@babylonjs/core';

/**
 * Photorealistic procedural textures inspired by GybeForce / Mediterranean golden-hour sailing:
 * - Warm backlit cream Dacron sailcloth with diagonal tension creases, panel seams,
 *   ghosted opposite-side sail numbers, draft stripes, and telltale window.
 * - Diamond-grip non-slip cockpit/deck texture & weathered teak wood grain.
 */
export function createDacronSailTexture(scene: Scene, sailNumber: string): DynamicTexture {
  const tex = new DynamicTexture(`sailTex_${sailNumber}`, { width: 512, height: 512 }, scene, true);
  const ctx = tex.getContext();

  const parts = sailNumber.trim().split(/\s+/);
  const country = parts[0] ?? 'BRA';
  const digits = parts[1] ?? '4166';

  // Crisp white Optimist Dacron sailcloth with subtle sunlit shading.
  const bg = ctx.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, '#f8fafc');
  bg.addColorStop(0.55, '#f1f4f7');
  bg.addColorStop(1, '#e6ebf0');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Fine woven Dacron ripstop grid.
  ctx.strokeStyle = 'rgba(120, 134, 148, 0.11)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 512; i += 10) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Soft diagonal tension creases radiating from the clew (bottom-right).
  for (let c = 0; c < 8; c++) {
    ctx.strokeStyle = c % 2 === 0 ? 'rgba(95, 110, 126, 0.08)' : 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 3 + (c % 3) * 2;
    ctx.beginPath();
    ctx.moveTo(500, 495 - c * 15);
    ctx.quadraticCurveTo(320 - c * 12, 340 - c * 22, 60 + c * 24, 150 + c * 28);
    ctx.stroke();
  }

  // Horizontal Dacron panel stitching seams.
  ctx.strokeStyle = 'rgba(120, 132, 146, 0.34)';
  ctx.lineWidth = 1.4;
  for (const y of [118, 224, 330, 428]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Subtle corner reinforcement patches & red sailmaker tack mark (bottom-left like real Optimist).
  ctx.fillStyle = 'rgba(205, 214, 224, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 512, 48, 0, Math.PI * 2);
  ctx.arc(512, 512, 46, 0, Math.PI * 2);
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.arc(512, 0, 50, 0, Math.PI * 2);
  ctx.fill();

  // Horizontal lower visibility window near the foot (matches real Optimist sail photo).
  ctx.fillStyle = 'rgba(145, 184, 216, 0.34)';
  ctx.fillRect(156, 444, 240, 32);
  ctx.strokeStyle = 'rgba(235, 241, 247, 0.9)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(156, 444, 240, 32);

  // Two leech battens (talas) along the trailing edge (right side).
  ctx.fillStyle = 'rgba(160, 172, 184, 0.55)';
  ctx.fillRect(424, 232, 84, 7);
  ctx.fillRect(418, 354, 90, 7);

  // Official Optimist burgundy-red color (#941b2c) for IODA insignia & staggered sail numbers.
  const iodaRed = '#941b2c';

  // 1) Official IODA Optimist insignia (O with vertical I extending below) in upper-right near leech.
  ctx.strokeStyle = iodaRed;
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.arc(348, 86, 26, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(348, 60);
  ctx.lineTo(348, 128);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(336, 128);
  ctx.lineTo(360, 128);
  ctx.stroke();

  // 2) Ghosted mirrored bleed-through of opposite-side numbers (staggered slightly left/up like real IODA rules!).
  ctx.save();
  ctx.translate(222, 0);
  ctx.scale(-1, 1);
  ctx.fillStyle = 'rgba(148, 27, 44, 0.30)';
  ctx.font = '800 52px Inter, Arial, sans-serif';
  ctx.fillText(country, -ctx.measureText(country).width * 0.5, 198);
  ctx.font = '800 54px Inter, Arial, sans-serif';
  ctx.fillText(digits, -ctx.measureText(digits).width * 0.5, 256);
  ctx.restore();

  // 3) Primary 2-line sail numbers aligned on the right (leech side) below the IODA insignia.
  ctx.save();
  ctx.fillStyle = iodaRed;
  ctx.font = '800 52px Inter, Arial, sans-serif';
  ctx.fillText(country, 368 - ctx.measureText(country).width * 0.5, 188);
  ctx.font = '800 56px Inter, Arial, sans-serif';
  ctx.fillText(digits, 368 - ctx.measureText(digits).width * 0.5, 294);
  ctx.restore();

  // Small red sailmaker corner mark near tack (bottom-left).
  ctx.fillStyle = iodaRed;
  ctx.fillRect(42, 466, 12, 24);

  tex.update();
  return tex;
}

export function createTeakWoodTexture(scene: Scene, id: string): DynamicTexture {
  const tex = new DynamicTexture(`teakTex_${id}`, { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#a4723e';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 96; i++) {
    const x = (i * 29) % 256;
    const w = 1 + (i % 3);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(64, 40, 18, 0.25)' : 'rgba(218, 178, 122, 0.18)';
    ctx.fillRect(x, 0, w, 256);
  }
  tex.update();
  return tex;
}

export function createNonSlipDeckTexture(scene: Scene, id: string): DynamicTexture {
  const tex = new DynamicTexture(`deckTex_${id}`, { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext();

  // Warm tan/beige fiberglass non-slip deck tone (GybeForce style).
  ctx.fillStyle = '#c9bba3';
  ctx.fillRect(0, 0, 256, 256);

  // Fine woven diamond-grip bump pattern.
  ctx.strokeStyle = 'rgba(110, 96, 76, 0.22)';
  ctx.lineWidth = 1;
  for (let i = -256; i < 512; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 256, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + 256, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
  }
  tex.update();
  return tex;
}
