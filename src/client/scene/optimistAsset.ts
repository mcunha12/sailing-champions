import { AssetContainer, Scene, SceneLoader } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

/**
 * Pré-carrega public/models/optimist.glb uma única vez em um AssetContainer fora da cena.
 * Todas as instâncias de OptimistBoatMesh compartilham as texturas embutidas (2048x2048)
 * sem novo download nem duplicação de VRAM.
 */
export async function loadOptimistAssetContainer(
  scene: Scene
): Promise<AssetContainer | null> {
  try {
    const container = await SceneLoader.LoadAssetContainerAsync(
      '/models/',
      'optimist.glb',
      scene
    );
    return container;
  } catch (err) {
    console.warn(
      '[Optimist] Não foi possível carregar /models/optimist.glb; usando casco procedural de fallback.',
      err
    );
    return null;
  }
}
