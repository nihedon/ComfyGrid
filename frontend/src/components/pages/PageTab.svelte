<script lang="ts">
  import { CircleAlert } from '@lucide/svelte';
  import { t } from '@/i18n/i18n';
  import { workflowManager } from '@/managers/workflow-manager';
  import { updateBoardFloatingState } from '@/services/gridstack-service';
  import { appState } from '@/states/app-state.svelte';
  import type { PageId } from '@/states/ui-state.svelte';

  let {
    id,
    text,
    title,
  }: {
    id: PageId;
    text: string;
    title?: string;
  } = $props();

  const state = appState.comfyUiState;
  const showStatus = $derived(id === 'comfyui' && state.recovering);
  const uiState = appState.uiState;

  const isActive = $derived(uiState.activePageId === id);

  function changeActiveTab() {
    uiState.activePageId = id;
    if (!state.available) return;
    if (id === 'comfyui') {
      uiState.needRefresh = true;
    } else if (id === 'grid') {
      if (uiState.needRefresh) {
        uiState.needRefresh = false;
        workflowManager.loadCurrentWorkflow(undefined, { preserveTranslations: true });
      } else {
        updateBoardFloatingState();
      }
    }
  }
</script>

<li class="nav-item" title={showStatus ? $t(state.statusKey) : title ?? ''}>
  <button
    class="nav-link"
    class:active={isActive}
    role="tab {id}"
    aria-selected={isActive}
    onclick={changeActiveTab}
  >
    {text}
    {#if showStatus}
      {#if state.busy && state.isBackendConnected}
        <span class="spinner-border spinner-border-sm ms-1" aria-hidden="true"></span>
      {:else}
        <CircleAlert size={17} class="text-danger ms-1" aria-hidden="true" />
      {/if}
      <span class="visually-hidden">{$t(state.statusKey)}</span>
    {/if}
  </button>
</li>

<style lang="scss">
  .nav-item {
    position: relative;
    display: flex;
    align-items: center;
  }
</style>
