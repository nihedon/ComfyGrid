<script lang="ts">
  import ComfyUiPage from '@/components/pages/ComfyUiPage.svelte';
  import FilesPage from '@/components/pages/FilesPage.svelte';
  import GridPage from '@/components/pages/GridPage.svelte';
  import SavedImageViewer from '@/components/pages/SavedImageViewer.svelte';
  import ImageInfoPage from '@/components/pages/ImageInfoPage.svelte';
  import SettingsPage from '@/components/pages/SettingsPage.svelte';
  import { loadPages } from '@/services/pages-service';
  import { appState } from '@/states/app-state.svelte';

  let { initializing }: { initializing?: boolean } = $props();

  const uiState = appState.uiState;
  let viewerOpened = $state(false);
  $effect(() => {
    if (uiState.activePageId === 'viewer') viewerOpened = true;
  });
  const comfyUiState = appState.comfyUiState;
</script>

<section
  class="h-100 position-relative overflow-y-auto"
  style:display={comfyUiState.graphReady && !comfyUiState.transition ? '' : 'none'}
  style:opacity={initializing ? '0' : ''}
  style:pointer-events={!comfyUiState.graphReady || initializing || comfyUiState.transition
    ? 'none'
    : ''}
>
  <GridPage />
  <ComfyUiPage />
  <ImageInfoPage />
  {#if viewerOpened}
    <SavedImageViewer active={uiState.activePageId === 'viewer'} />
  {/if}

  {#await loadPages() then extraPages}
    {#each extraPages as page (page.id)}
      <div style:display={uiState.activePageId === page.id ? '' : 'none'}>
        <!-- TODO -->
      </div>
    {/each}
  {/await}

  {#if uiState.activePageId === 'files'}
    <FilesPage />
  {/if}

  {#if uiState.activePageId === 'settings'}
    <SettingsPage />
  {/if}
</section>
