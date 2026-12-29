import { DynamicTexture, Scene } from '@babylonjs/core';

/**
 * Procedural PBR textures (NotSlopexe decals, cloth seams, wood grain & wear)
 * without external image dependencies.
 */
export function createDacronSailTexture(scene: Scene, sailNumber: string): DynamicTexture {
  const tex = new DynamicTexture(`sailTex_${sailNumber}`, { width: 512, height: 512 }, scene, true);
  const ctx = tex.getContext();

  // Warm off-white Dacron sailcloth base.
  ctx.fillStyle = '#f6f8fa';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle woven ripstop grid.
  ctx.strokeStyle = 'rgba(180, 194, 206, 0.22)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 512; i += 16) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Horizontal Dacron panel stitching seams.
  ctx.strokeStyle = 'rgba(130, 148, 164, 0.45)';
  ctx.lineWidth = 1.5;
  for (const y of [102, 204, 306, 408]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Reinforced corner patches (tack, clew, throat, peak).
  ctx.fillStyle = 'rgba(205, 215, 224, 0.55)';
  ctx.beginPath();
  ctx.arc(0, 512, 58, 0, Math.PI * 2);
  ctx.arc(512, 512, 54, 0, Math.PI * 2);
  ctx.arc(0, 0, 54, 0, Math.PI * 2);
  ctx.arc(512, 0, 58, 0, Math.PI * 2);
  ctx.fill();

  // Racing draft stripes (let the sailor read sail camber visually!).
  ctx.fillStyle = 'rgba(21, 56, 82, 0.78)';
  ctx.fillRect(28, 165, 440, 6);
  ctx.fillRect(28, 335, 440, 6);

  // Classic Optimist class insignia (IO) + sail number decal.
  ctx.strokeStyle = '#153852';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(240, 108, 30, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(240, 68);
  ctx.lineTo(240, 148);
  ctx.stroke();

  ctx.fillStyle = '#153852';
  ctx.font = 'bold 46px Inter, Arial, sans-serif';
  ctx.fillText(sailNumber, 155, 268);

  // Tell-tale window strip along luff.
  ctx.fillStyle = 'rgba(205, 224, 236, 0.35)';
  ctx.fillRect(88, 110, 48, 290);

  tex.update();
  return tex;
}

export function createTeakWoodTexture(scene: Scene, id: string): DynamicTexture {
  const tex = new DynamicTexture(`teakTex_${id}`, { width: 256, height: 256 }, scene, true);
  const ctx = tex.getContext();

  ctx.fillStyle = '#a87844';
  ctx.fillRect(0, 0, 256, 256);

  // Longitudinal wood grain streaks & subtle weathering.
  for (let i = 0; i < 90; i++) {
    const x = (i * 29) % 256;
    const w = 1 + (i % 3);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(72, 46, 22, 0.22)' : 'rgba(215, 174, 118, 0.16)';
    ctx.fillRect(x, 0, w, 256);
  }
  tex.update();
  return tex;
}
