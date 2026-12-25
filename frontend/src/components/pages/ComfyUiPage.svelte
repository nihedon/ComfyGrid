<script lang="ts">
  import StartupLogs from '../sections/StartupLogs.svelte';
  import { CircleAlert, RotateCw } from '@lucide/svelte';
  import { t } from '@/i18n/i18n';
  import { reloadComfyUi, restartComfyUi } from '@/services/comfyui-lifecycle-service';
  import { onDestroy } from 'svelte';
  import { appState } from '@/states/app-state.svelte';
  import type { ComfyWindow } from '@/states/comfyui-state.svelte';
  import logger from '@/utils/logger';

  let iframeRef = $state<HTMLIFrameElement>();
  let registeredFrame: HTMLIFrameElement | undefined;
  let destroyed = false;

  const uiState = appState.uiState;
  const comfyUiState = appState.comfyUiState;
  let frameStarted = $state(false);
  let refreshingWidgets = $state(false);
  let lastReloadVersion = comfyUiState.frameReloadVersion;

  $effect(() => {
    if (comfyUiState.started) frameStarted = true;
  });

  $effect(() => {
    const active = uiState.activePageId === 'comfyui';
    const api = comfyUiState.window?.comfyAPI?.app?.app?.comfyGridDomWidgets;
    let cancelled = false;
    if (active && comfyUiState.available && api?.refreshInvalidatedWidgets) {
      refreshingWidgets = true;
      api
        .refreshInvalidatedWidgets()
        .catch((error) => {
          logger.warn('Failed to refresh ComfyUI widgets', error);
        })
        .finally(() => {
          if (!cancelled) refreshingWidgets = false;
        });
    } else refreshingWidgets = false;
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!iframeRef) return;
    registeredFrame = iframeRef;
    comfyUiState.iframe = iframeRef;
    comfyUiState.window = iframeRef.contentWindow as ComfyWindow;
  });

  $effect(() => {
    const version = comfyUiState.frameReloadVersion;
    if (version === lastReloadVersion) return;
    lastReloadVersion = version;
    if (iframeRef && frameStarted) iframeRef.src = '/';
  });

  onDestroy(() => {
    destroyed = true;
    if (registeredFrame && comfyUiState.iframe === registeredFrame) {
      comfyUiState.iframe = null;
      comfyUiState.window = null;
    }
  });

  function injectBridge(frame: HTMLIFrameElement) {
    if (destroyed || !comfyUiState.started || (iframeRef && iframeRef !== frame)) return;
    const iframeDoc = frame.contentDocument || frame.contentWindow?.document;
    if (!iframeDoc) return;

    registeredFrame = frame;
    comfyUiState.iframe = frame;
    comfyUiState.window = frame.contentWindow as ComfyWindow;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const app = comfyUiState.window?.comfyAPI?.app?.app as any;
    const graphReady = app?.comfyGridWorkflows?.isGraphReady?.() ?? app?.graph?._nodes?.length > 0;
    if (graphReady && !comfyUiState.graphReady) {
      window.dispatchEvent(new CustomEvent('comfygrid:graph_ready', { detail: { app } }));
    }
  }
</script>

<div
  id="comfyui-page"
  class="position-absolute w-100 h-100 top-0 start-0"
  inert={!comfyUiState.available || uiState.activePageId !== 'comfyui'}
  class:active={uiState.activePageId === 'comfyui' && comfyUiState.available && !refreshingWidgets}
>
  <iframe
    class="w-100 h-100 d-block"
    title="ComfyUI"
    onload={(event) => injectBridge(event.currentTarget as HTMLIFrameElement)}
    src={frameStarted ? '/' : 'about:blank'}
    bind:this={iframeRef}
  ></iframe>
</div>

{#if uiState.activePageId === 'comfyui' && comfyUiState.recovering}
  <div class="h-100 d-flex flex-column align-items-center justify-content-center gap-3 text-center p-3" role="status">
    {#if comfyUiState.busy && comfyUiState.isBackendConnected}
      <span class="spinner-border text-primary" aria-hidden="true"></span>
    {:else}
      <CircleAlert size={36} class="text-danger" />
    {/if}
    <h5 class="mb-0">{$t(comfyUiState.statusKey)}</h5>
    {#if comfyUiState.isBackendConnected && !comfyUiState.statusPending}
      {#if comfyUiState.transition === 'restart'}
        <div class="restart-logs text-start"><StartupLogs /></div>
      {/if}
      {#if comfyUiState.transitionError}
        <div class="text-body-secondary text-break">
          {comfyUiState.transitionError === 'log.comfyui.lifecycle.timeout'
            ? $t('log.comfyui.lifecycle.timeout') : comfyUiState.transitionError}
        </div>
      {/if}
      {#if comfyUiState.started && comfyUiState.transitionError}
        <button class="btn btn-outline-primary" onclick={reloadComfyUi}>{$t('menu.comfyui.reload')}</button>
      {/if}
      {#if comfyUiState.canRestart}
        <button class="btn btn-primary" onclick={restartComfyUi}>
          <RotateCw size={16} class="me-1" />{$t('menu.comfyui.restart')}
        </button>
      {:else if comfyUiState.mode === 'connect' && !comfyUiState.started}
        <p class="text-body-secondary">{$t('comfyui.external_wait')}</p>
      {/if}
    {/if}
  </div>
{/if}

<style lang="scss">
  .restart-logs {
    width: min(100%, 70rem);
    overflow: auto;
    line-height: 1.5;
  }

  #comfyui-page:not(.active) {
    position: absolute;
    opacity: 0.001;
    pointer-events: none;
    user-select: none;
    -webkit-user-select: none;
    -moz-user-select: none;
    -ms-user-select: none;
  }
</style>
