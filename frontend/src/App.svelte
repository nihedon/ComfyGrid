<script lang="ts">
  import { untrack } from 'svelte';
  import { onDestroy, onMount } from 'svelte';
  import { RefreshCw, RotateCw, TriangleAlert } from '@lucide/svelte';
  import LoadingScreen from '@/components/common/LoadingScreen.svelte';
  import SetupScreen from '@/components/common/SetupScreen.svelte';
  import SharedThumbnailPopover from '@/components/common/SharedThumbnailPopover.svelte';
  import ToastContainer from '@/components/common/ToastContainer.svelte';
  import DescriptionModal from '@/components/modals/DescriptionModal.svelte';
  import Dialog from '@/components/modals/Dialog.svelte';
  import ModelsModal from '@/components/modals/ModelsModal.svelte';
  import OllamaSettingModal from '@/components/modals/OllamaSettingModal.svelte';
  import PaintModal from '@/components/modals/PaintModal.svelte';
  import { loadTranslations, setLanguage } from '@/i18n/i18n';
  import { BOOTSWATCH_THEME_OPT_KEY, applyBootswatchTheme } from '@/services/bootswatch-service';
  import {
    callOptionsChangedCallbacks,
    callUiLoadedCallbacks,
    setupCallbacks,
  } from '@/services/callback-service';
  import {
    cancelComfyUiTransition,
    handleComfyUiGraphReady,
  } from '@/services/comfyui-lifecycle-service';
  import { loadExtensions } from '@/services/extension-service';
  import { ensureAllModels } from '@/services/models-service';
  import { loadOpts } from '@/services/options-service';
  import { handleWorkflowPaste } from '@/services/workflow-paste-service';
  import { appState } from '@/states/app-state.svelte';
  import type { DropdownFormInfo } from '@/states/option-state.svelte';
  import type { ComfyApp } from '@/types/comfy-model';
  import logger, { setDebugMode } from '@/utils/logger';
  import Body from './Body.svelte';
  import Header from './Header.svelte';
  import { comfyGridApiClient } from './api/api-client';
  import { bindKeyboardShortcuts } from './helpers/keybind.svelte';

  let initialized = false;

  let initializing = $state(true);
  let launched = $state(false);
  let showScreen = $state(false);
  let preferencesReady = $state(false);

  const comfyUiState = appState.comfyUiState;
  const optionState = appState.optionState;
  const uiState = appState.uiState;

  $effect(() => {
    setDebugMode(Boolean(appState.isDebugMode));
  });

  function handleSetupLaunched() {
    launched = true;
    void checkSetupStatus(true);
  }

  async function checkSetupStatus(modeOnly = false) {
    const res = await comfyGridApiClient.getSetupStatus();
    if (res.ok) {
      comfyUiState.mode = res.json.mode;
      if (!modeOnly && !comfyUiState.workspaceReady) launched = res.json.launched;
    }
  }

  // Re-check setup status when backend reconnects
  $effect(() => {
    if (comfyUiState.isBackendConnected) {
      untrack(() => checkSetupStatus());
    }
  });

  // ComfyUI initialization: triggered once when ComfyUI becomes available
  $effect(() => {
    if (!comfyUiState.started || !preferencesReady) {
      logger.log('ComfyUI not available');
      return;
    }
    if (!initialized) {
      initialized = true;
      untrack(async () => {
        setupCallbacks();

        await loadExtensions();

        await ensureAllModels();

        bindKeyboardShortcuts();

        const res = await comfyGridApiClient.getVersionInfo();
        if (res.ok) {
          appState.version = res.json;
        } else {
          appState.version = {
            branch: 'unknown',
            commit: 'unknown',
            tag: 'unknown',
            date: 'unknown',
            comitter: 'unknown',
          };
        }

        initializing = false;
      });
    }
  });

  $effect(() => {
    if (comfyUiState.graphReady && !initializing && !comfyUiState.transition) {
      comfyUiState.workspaceReady = true;
      callOptionsChangedCallbacks();
      callUiLoadedCallbacks();
    }
  });

  // Language change: triggered when the language setting of options changes
  $effect(() => {
    if (!preferencesReady) return;
    const selectedLang = optionState.get('ComfyGrid.ui.language');
    setLanguage(selectedLang);
  });

  // Theme change: triggered when the color theme setting of options changes
  $effect(() => {
    const theme = optionState.get('ComfyGrid.theme.color_theme');
    if (!theme) {
      return;
    }

    const root = document.documentElement;
    if (theme === 'auto') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const applySystemTheme = () => {
        if (media.matches) root.setAttribute('data-bs-theme', 'dark');
        else root.removeAttribute('data-bs-theme');
      };
      applySystemTheme();
      media.addEventListener('change', applySystemTheme);
      return () => media.removeEventListener('change', applySystemTheme);
    } else if (theme !== '') {
      root.setAttribute('data-bs-theme', theme);
    } else {
      root.removeAttribute('data-bs-theme');
    }
  });

  // Bootswatch theme: apply saved CSS on startup and when changed
  $effect(() => {
    const themeUrl = optionState.opts.get(BOOTSWATCH_THEME_OPT_KEY) as string | undefined;
    applyBootswatchTheme(themeUrl || null);
  });

  function isValidDragData(e: DragEvent): boolean {
    const types = e.dataTransfer?.types || [];
    return types.includes('Files');
  }

  function handleDragEnter(e: DragEvent) {
    if (!isValidDragData(e)) {
      return;
    }
    e.preventDefault();
    uiState.isDragging = comfyUiState.available;
  }

  function handleDragOver(e: DragEvent) {
    if (!isValidDragData(e)) {
      return;
    }
    e.preventDefault();
  }

  function handleDragLeave(e: DragEvent) {
    // Only reset when cursor leaves the window (relatedTarget is null)
    if (e.relatedTarget != null) {
      return;
    }
    e.preventDefault();
    uiState.isDragging = false;
  }

  function handleDropFallback(e: DragEvent) {
    if (!isValidDragData(e)) {
      return;
    }
    e.preventDefault();
    uiState.isDragging = false;
  }

  async function handleOpenSetup() {
    comfyUiState.workspaceReady = false;
    cancelComfyUiTransition();
    try {
      await comfyGridApiClient.postSetupStop();
    } catch (e) {
      logger.error('Failed to stop ComfyUI setup:', e);
    }
    // A stop notification may have started recovery while the request was pending.
    cancelComfyUiTransition();
    comfyUiState.started = false;
    comfyUiState.graphReady = false;
    initialized = false;
    initializing = true;
    launched = false;
  }

  function handleGraphReady(event: Event) {
    void handleComfyUiGraphReady((event as CustomEvent<{ app: ComfyApp }>).detail?.app);
  }

  onMount(async () => {
    window.addEventListener('paste', handleWorkflowPaste);
    window.addEventListener('comfygrid:open_setup', handleOpenSetup);
    window.addEventListener('comfygrid:graph_ready', handleGraphReady);
    launched = false;
    await loadOpts();
    const languageForm = optionState.forms.get('ComfyGrid.ui.language') as
      DropdownFormInfo | undefined;
    const choices = languageForm?.choices ?? ['en', 'ja'];
    await loadTranslations(choices.filter((choice) => choice !== 'auto'));
    await setLanguage(optionState.get('ComfyGrid.ui.language'));
    preferencesReady = true;
    await checkSetupStatus();
    showScreen = true;
    document.documentElement.addEventListener('dragenter', handleDragEnter);
    document.documentElement.addEventListener('dragover', handleDragOver);
    document.documentElement.addEventListener('dragleave', handleDragLeave);
    document.documentElement.addEventListener('drop', handleDropFallback);
  });

  onDestroy(() => {
    window.removeEventListener('paste', handleWorkflowPaste);
    cancelComfyUiTransition();
    window.removeEventListener('comfygrid:open_setup', handleOpenSetup);
    window.removeEventListener('comfygrid:graph_ready', handleGraphReady);
    document.documentElement.removeEventListener('dragenter', handleDragEnter);
    document.documentElement.removeEventListener('dragover', handleDragOver);
    document.documentElement.removeEventListener('dragleave', handleDragLeave);
    document.documentElement.removeEventListener('drop', handleDropFallback);
  });
</script>

<svelte:boundary>
  <main class="vstack h-100 w-100" class:comfyui-offline={comfyUiState.recovering}>
    {#if showScreen}
      {#if !launched}
        <SetupScreen onLaunched={handleSetupLaunched} />
      {:else}
        {@const ready = comfyUiState.graphReady && !initializing && !comfyUiState.transition}
        {#if ready || comfyUiState.recovering || (uiState.workflowMenuOpen && comfyUiState.transition === 'loading')}
          <Header />
        {/if}
        {#if !ready && !comfyUiState.recovering}
          <LoadingScreen {initializing} />
        {/if}
        <Body {initializing} />
      {/if}
    {/if}
  </main>

  <ModelsModal />
  <PaintModal />
  <DescriptionModal />
  <ToastContainer />
  <Dialog />
  <SharedThumbnailPopover />
  <OllamaSettingModal />

  {#snippet failed(error, reset)}
    {@const err = error as Error}
    <div class="container py-5">
      <div class="row justify-content-center">
        <div class="col-md-8">
          <div class="card border-danger shadow-lg">
            <div class="card-header bg-danger text-white d-flex align-items-center gap-2">
              <TriangleAlert size={20} />
              <h5 class="card-title mb-0">Application Error</h5>
            </div>
            <div class="card-body">
              <p class="card-text text-muted">
                An unexpected error occurred in the application view. You can try to reset the view
                or reload the page.
              </p>
              <div
                class="alert alert-secondary font-monospace text-wrap small my-3"
                style="max-height: 250px; overflow-y: auto;"
              >
                <strong>{err?.name || 'Error'}:</strong>
                {err?.message || err}
                {#if err?.stack}
                  <pre class="mt-2 mb-0 text-muted" style="white-space: pre-wrap;">{err.stack}</pre>
                {/if}
              </div>
              <div class="d-flex justify-content-end gap-2 mt-4">
                <button type="button" class="btn btn-outline-secondary" onclick={reset}>
                  <RefreshCw size={16} class="me-1" />Reset View
                </button>
                <button
                  type="button"
                  class="btn btn-danger"
                  onclick={() => globalThis.location.reload()}
                >
                  <RotateCw size={16} class="me-1" />Reload Page
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  {/snippet}
</svelte:boundary>
