<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Workflow, X } from '@lucide/svelte';
  import AppMenu from '@/components/common/AppMenu.svelte';
  import { t } from '@/i18n/i18n';
  import { workflowManager } from '@/managers/workflow-manager';
  import { appState } from '@/states/app-state.svelte';
  import type { OpenWorkflowInfo } from '@/types/comfy-workflow';
  import type { MenuEntry } from '@/types/menu';
  import logger from '@/utils/logger';

  const uiState = appState.uiState;

  let workflowTabs = $state<OpenWorkflowInfo[]>([]);
  let isSwitching = $state(false);

  function refreshWorkflowTabs() {
    const next = appState.bridge?.getOpenWorkflows() ?? [];
    if (
      next.length !== workflowTabs.length ||
      next.some(
        (item, index) =>
          item.path !== workflowTabs[index].path ||
          item.name !== workflowTabs[index].name ||
          item.selected !== workflowTabs[index].selected ||
          item.isRunning !== workflowTabs[index].isRunning,
      )
    ) {
      workflowTabs = next;
    }
  }

  $effect(() => {
    if (!uiState.workflowMenuOpen) return;
    // ComfyUI closes tabs asynchronously, including after save confirmation.
    const interval = setInterval(refreshWorkflowTabs, 200);
    return () => clearInterval(interval);
  });

  onDestroy(() => {
    uiState.workflowMenuOpen = false;
  });

  async function handleSelectTab(item: OpenWorkflowInfo) {
    if (item.selected || isSwitching) return;

    const app = appState.comfyUiState.app;
    const bridge = appState.bridge;
    if (!app || !bridge) return;
    isSwitching = true;
    try {
      await bridge.selectWorkflow(item.path);
      if (appState.comfyUiState.app !== app) return;
      refreshWorkflowTabs();
      if (uiState.activePageId !== 'grid' && uiState.activePageId !== 'comfyui') {
        uiState.needRefresh = true;
      }
    } catch (error) {
      if (appState.comfyUiState.app !== app) return;
      logger.error('Failed to switch ComfyUI workflow tab:', error);
      appState.toastState.addToast({ type: 'error', message: $t('toast.workflow_apply_failed') });
    } finally {
      isSwitching = false;
    }
  }
  function handleCloseTab(item: OpenWorkflowInfo) {
    if (isSwitching) return;
    try {
      const closing = appState.bridge?.closeWorkflow(item.path, () => {
        void workflowManager
          .loadCurrentWorkflow(undefined, { onlyIfChanged: true })
          .catch((error) => {
            logger.error('Failed to sync Grid after closing a ComfyUI workflow tab:', error);
            appState.toastState.addToast({
              type: 'error',
              message: $t('toast.workflow_apply_failed'),
            });
          });
      });
      refreshWorkflowTabs();
      if (closing?.isModified) {
        uiState.activePageId = 'comfyui';
        uiState.needRefresh = true;
      }
    } catch (error) {
      logger.error('Failed to close ComfyUI workflow tab:', error);
      appState.toastState.addToast({ type: 'error', message: $t('toast.workflow_close_failed') });
    }
  }

  const items = $derived(
    workflowTabs.map((item): MenuEntry => ({
      id: item.path,
      kind: 'action',
      label: item.name,
      selected: item.selected,
      busyLabel: item.isRunning ? $t('menu.workflow_running') : undefined,
      disabled: isSwitching,
      onSelect: () => handleSelectTab(item),
      trailingAction: {
        label: $t('menu.close_workflow', { name: item.name }),
        icon: X,
        onSelect: () => handleCloseTab(item),
      },
    })),
  );
</script>

<AppMenu
  {items}
  onOpenChange={(open) => {
    uiState.workflowMenuOpen = open;
    if (open) refreshWorkflowTabs();
  }}
>
  {#snippet trigger({ props })}
    <button
      {...props}
      class="dropdown-toggle btn btn-outline-secondary d-flex justify-content-center align-items-center p-1"
      type="button"
      aria-label={$t('menu.workflows')}
      style="width: 2.2rem; height: 2.2rem;"
      ><Workflow size={18} />
    </button>
  {/snippet}
</AppMenu>

<style lang="scss">
  .dropdown-toggle::after {
    display: none;
  }
</style>
