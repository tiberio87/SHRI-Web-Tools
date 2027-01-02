// Scene-release detection orchestration for the renderer. Calls the main process
// (window.api.detectScene) and reflects the result into shared state + the UI.
// When a scene release is detected, the exact scene name becomes the upload
// title (handled in upload-kit buildUploadTitleBase reading state.sceneInfo).

import { state } from './state.js';

export function createSceneManager(deps) {
  const {
    ui,
    logDebug,
    showToast,
    loadSettings,
    isDiscStructure,
    refreshMainUploadTitle
  } = deps;

  function getPathBaseName(value) {
    const str = String(value || '');
    const idx = Math.max(str.lastIndexOf('/'), str.lastIndexOf('\\'));
    return idx >= 0 ? str.slice(idx + 1) : str;
  }

  function computeReleaseBase() {
    const isDisc = typeof isDiscStructure === 'function' && isDiscStructure();
    // Disc structures keep the release name in the folder, not the inner m2ts.
    const selected = isDisc
      ? (state.targetPath || state.mainVideo || '')
      : (state.mainVideo || state.targetPath || '');
    return { base: getPathBaseName(selected), isDisc };
  }

  function updateSceneIndicator() {
    if (!ui.sceneIndicator) {
      return;
    }
    const info = state.sceneInfo;
    if (info && info.scene && info.sceneName) {
      ui.sceneIndicator.classList.remove('hidden');
      if (ui.sceneNameText) {
        const src = info.source ? ` (${info.source})` : '';
        ui.sceneNameText.textContent = `${info.sceneName}${src}`;
      }
      if (ui.openSceneNfoBtn) {
        ui.openSceneNfoBtn.classList.toggle('hidden', !info.nfoPath);
      }
    } else {
      ui.sceneIndicator.classList.add('hidden');
      if (ui.sceneNameText) {
        ui.sceneNameText.textContent = '';
      }
      if (ui.openSceneNfoBtn) {
        ui.openSceneNfoBtn.classList.add('hidden');
      }
    }
  }

  function resetScene() {
    state.sceneInfo = null;
    updateSceneIndicator();
  }

  // La verifica corre insieme alla ricerca dei metadata: si chiama quando finisce l'una e l'altra.
  function applySceneImdb() {
    if (state.sceneInfo?.imdb && state.metadata && !state.metadata.imdbId) {
      state.metadata.imdbId = String(state.sceneInfo.imdb);
    }
  }

  async function runSceneDetection() {
    if (!state.targetPath) {
      return;
    }
    resetScene();
    const openedPath = state.targetPath;
    const settings = loadSettings?.() || {};
    if (settings.sceneDetect === false) {
      resetScene();
      return;
    }
    const { base, isDisc } = computeReleaseBase();
    if (!base) {
      resetScene();
      return;
    }
    try {
      logDebug?.('scene: detect start', { base, isDisc });
      const res = await window.api.detectScene({ base, isDisc });
      if (state.targetPath !== openedPath) {
        return;
      }
      if (res && res.ok && res.scene) {
        state.sceneInfo = {
          scene: true,
          sceneName: res.sceneName || '',
          imdb: res.imdb || null,
          source: res.source || '',
          nfoPath: res.nfoPath || ''
        };
        // Mirror a resolved IMDb id into metadata if we didn't have one.
        applySceneImdb();
        logDebug?.('scene: detected', state.sceneInfo);
        refreshMainUploadTitle?.();
        showToast?.(`Scene rilevata: ${res.sceneName}`, 'success');
      } else {
        state.sceneInfo = null;
        if (res && res.ok === false && res.error) {
          logDebug?.('scene: error', { error: res.error });
        } else {
          logDebug?.('scene: no match', {});
        }
      }
    } catch (err) {
      if (state.targetPath !== openedPath) {
        return;
      }
      state.sceneInfo = null;
      logDebug?.('scene: exception', { error: String(err?.message || err) });
    }
    updateSceneIndicator();
  }

  function initSceneEvents() {
    if (ui.openSceneNfoBtn) {
      ui.openSceneNfoBtn.addEventListener('click', () => {
        const nfoPath = state.sceneInfo?.nfoPath;
        if (nfoPath) {
          window.api.openPath(nfoPath);
        }
      });
    }
  }

  return {
    runSceneDetection,
    applySceneImdb,
    resetScene,
    updateSceneIndicator,
    initSceneEvents
  };
}
