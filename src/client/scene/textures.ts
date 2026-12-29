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

  // Warm cream/ivory Dacron sunlit base (golden-hour backlit warmth).
  const bg = ctx.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, '#f3ebd8');
  bg.addColorStop(0.55, '#ede0c7');
  bg.addColorStop(1, '#dfd0b4');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Fine woven Dacron ripstop texture.
  ctx.strokeStyle = 'rgba(130, 114, 90, 0.14)';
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

  // Soft diagonal tension creases radiating upward/forward from the clew (bottom-right).
  for (let c = 0; c < 9; c++) {
    ctx.strokeStyle = c % 2 === 0 ? 'rgba(95, 78, 56, 0.12)' : 'rgba(255, 250, 238, 0.20)';
    ctx.lineWidth = 3 + (c % 3) * 2;
    ctx.beginPath();
    ctx.moveTo(500, 495 - c * 14);
    ctx.quadraticCurveTo(320 - c * 12, 340 - c * 22, 60 + c * 24, 150 + c * 28);
    ctx.stroke();
  }

  // Horizontal Dacron panel stitching seams.
  ctx.strokeStyle = 'rgba(98, 84, 66, 0.42)';
  ctx.lineWidth = 1.6;
  for (const y of [104, 208, 312, 416]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Dark navy foot-edge trim tape along bottom edge.
  ctx.fillStyle = '#182532';
  ctx.fillRect(0, 498, 512, 14);

  // Reinforced corner patches.
  ctx.fillStyle = 'rgba(190, 174, 148, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 512, 56, 0, Math.PI * 2);
  ctx.arc(512, 512, 52, 0, Math.PI * 2);
  ctx.arc(0, 0, 52, 0, Math.PI * 2);
  ctx.arc(512, 0, 56, 0, Math.PI * 2);
  ctx.fill();

  // Subtle ghosted bleed-through of opposite-side sail numbers (backlit translucency cue!).
  ctx.save();
  ctx.fillStyle = 'rgba(30, 38, 48, 0.16)';
  ctx.font = 'bold 48px Inter, Arial, sans-serif';
  ctx.fillText(sailNumber, 172, 232);
  ctx.restore();

  // Racing draft stripes.
  ctx.fillStyle = 'rgba(22, 44, 66, 0.78)';
  ctx.fillRect(24, 166, 456, 5);
  ctx.fillRect(24, 340, 456, 5);

  // Optimist class insignia (IO) + crisp sail number.
  ctx.strokeStyle = '#142638';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(244, 106, 29, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(244, 66);
  ctx.lineTo(244, 146);
  ctx.stroke();

  ctx.fillStyle = '#142638';
  ctx.font = 'bold 46px Inter, Arial, sans-serif';
  ctx.fillText(sailNumber, 154, 286);

  // Clear vinyl telltale window frame along luff (sky-tinted window behind the red/green telltales).
  ctx.fillStyle = 'rgba(130, 168, 206, 0.42)';
  ctx.fillRect(82, 128, 54, 246);
  ctx.strokeStyle = 'rgba(245, 240, 228, 0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(82, 128, 54, 246);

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
