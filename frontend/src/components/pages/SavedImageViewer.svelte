<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    ChevronDown,
    ChevronRight,
    FolderTree,
    Images,
    Info,
    Maximize,
    RefreshCw,
    Send,
  } from '@lucide/svelte';
  import { t } from '@/i18n/i18n';
  import { transferImageWorkflow } from '@/services/image-workflow-transfer';
  import { appState } from '@/states/app-state.svelte';

  type Entry = { name: string; created: number; version: string };
  type Folder = { folder: string; created: number };
  type Sort = 'newest' | 'oldest' | 'az' | 'za';
  const api = '/comfygrid/api/saved-images';
  let { active }: { active: boolean } = $props();
  let viewer: HTMLElement;
  let directories = $state.raw(new Map<string, Folder[]>());
  let folderPath = $state('');
  let selected = $state('');
  let folderSort = $state<Sort>('newest');
  let imageSort = $state<Sort>('newest');
  let treeOpen = $state(false);
  let panel = $state<'thumbs' | 'meta' | null>(null);
  let expanded = $state<string[]>(['.']);
  let explicitlyClosed = $state<string[]>([]);
  const collator = new Intl.Collator(undefined, { numeric: true });
  function compare(a: string, b: string, at: number, bt: number, sort: Sort) {
    if (sort === 'newest' && at !== bt) return bt - at;
    if (sort === 'oldest' && at !== bt) return at - bt;
    return sort === 'za' ? collator.compare(b, a) : collator.compare(a, b);
  }
  function parent(path: string) {
    return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
  }
  function sortedChildren(path: string) {
    return [...(directories.get(path) ?? [])].sort((a, b) =>
      compare(a.folder, b.folder, a.created, b.created, folderSort),
    );
  }
  let listing = $state.raw<{ path: string; files: Entry[] }>({ path: '', files: [] });
  let refreshVersion = $state(0);
  let imagesBusy = $state(false);
  let imagesError = $state(false);
  const files = $derived(
    [...(listing.path === folderPath ? listing.files : [])].sort((a, b) =>
      compare(a.name, b.name, a.created, b.created, imageSort),
    ),
  );
  const name = $derived(files.some((f) => f.name === selected) ? selected : files[0]?.name);
  const index = $derived(files.findIndex((f) => f.name === name));
  function selectFolder(path: string) {
    folderPath = path;
    selected = '';
  }
  function stepFile(offset: number) {
    if (files.length) selected = files[(index + offset + files.length) % files.length].name;
  }
  function sortImages(sort: Sort) {
    selected = name ?? '';
    imageSort = sort;
  }
  let steppingFolder = false;
  async function stepFolder(offset: number) {
    if (steppingFolder || busy) return;
    steppingFolder = true;
    const start = folderPath;
    const requests = directoryRequests;
    try {
      const next = await adjacentFolder(start, offset);
      if (next && active && !busy && requests === directoryRequests && folderPath === start)
        selectFolder(next);
    } catch {
      error = true;
    } finally {
      steppingFolder = false;
    }
  }

  async function adjacentFolder(path: string, offset: number) {
    const requests = directoryRequests;
    const interrupted = () => busy || requests !== directoryRequests;
    if (offset > 0) {
      await loadDirectories(path);
      if (interrupted()) return;
      const child = sortedChildren(path)[0];
      if (child) return child.folder;
    }
    while (path !== '.') {
      const ancestor = parent(path);
      await loadDirectories(ancestor);
      if (interrupted()) return;
      const siblings = sortedChildren(ancestor);
      const index = siblings.findIndex((folder) => folder.folder === path);
      if (index < 0) return;
      const sibling = siblings[index + offset];
      if (sibling) {
        path = sibling.folder;
        while (offset < 0) {
          await loadDirectories(path);
          if (interrupted()) return;
          const lastChild = sortedChildren(path).at(-1);
          if (!lastChild) break;
          path = lastChild.folder;
        }
        return path;
      }
      if (offset < 0) return ancestor;
      path = ancestor;
    }
  }
  let busy = $state(false);
  let transferring = $state(false);
  async function transfer() {
    const source = url;
    const filename = name;
    if (!filename || transferring) return;
    transferring = true;
    try {
      const res = await fetch(source + '&metadata=true');
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!active || url !== source || !viewer?.isConnected) return;
      let workflow = data?.workflow;
      if (typeof workflow === 'string') {
        try {
          workflow = JSON.parse(workflow);
        } catch {
          workflow = null;
        }
      }
      await transferImageWorkflow(filename.toLowerCase(), workflow, data?.comfygrid);
    } catch {
      if (active && viewer?.isConnected)
        appState.toastState.addToast({ type: 'error', message: $t('toast.workflow_apply_failed') });
    } finally {
      transferring = false;
    }
  }
  let error = $state(false);
  let imageError = $state(false);
  const details = $derived(panel === 'meta');
  let metadata = $state('');
  const url = $derived(name ? imageUrl(files[index]) : '');
  function imageUrl(file: Entry) {
    return (
      api + '/file?path=' + encodeURIComponent(folderPath + '/' + file.name) + '&v=' + file.version
    );
  }
  $effect(() => {
    const path = folderPath;
    const version = refreshVersion;
    imagesError = false;
    imagesBusy = false;
    if (!path || (!version && untrack(() => listing.path) === path)) return;
    imagesBusy = true;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(api + '/folder?path=' + encodeURIComponent(path), {
          signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const entries: Entry[] = await res.json();
        if (!controller.signal.aborted) listing = { path, files: entries };
      } catch {
        if (!controller.signal.aborted) imagesError = true;
      } finally {
        if (!controller.signal.aborted) imagesBusy = false;
      }
    })();
    return () => controller.abort();
  });

  let directoryRequests = new Map<string, Promise<void>>();
  let initializing = $state(true);
  async function initialize() {
    try {
      const res = await fetch(api + '/initial');
      if (!res.ok) throw new Error();
      const initial: typeof listing = await res.json();
      if (folderPath) return;
      listing = initial;
      selectFolder(listing.path);
    } catch {
      error = true;
    } finally {
      initializing = false;
    }
  }
  async function fetchDirectories(path: string): Promise<Folder[]> {
    const res = await fetch(api + '/directories?path=' + encodeURIComponent(path), {
      cache: 'no-store',
    });
    if (!res.ok) throw new Error();
    return res.json();
  }

  async function loadDirectories(path: string, force = false) {
    const pending = directoryRequests.get(path);
    if (pending) return pending;
    if (directories.has(path) && !force) return;
    const requests = directoryRequests;
    const request = fetchDirectories(path)
      .then((children) => {
        if (requests === directoryRequests) directories = new Map(directories).set(path, children);
      })
      .finally(() => requests.delete(path));
    requests.set(path, request);
    return request;
  }

  async function toggleFolder(path: string, open: boolean) {
    if (open) {
      explicitlyClosed = [...explicitlyClosed, path];
      expanded =
        path === '.'
          ? []
          : expanded.filter((folder) => folder !== path && !folder.startsWith(path + '/'));
      return;
    }
    error = false;
    explicitlyClosed = explicitlyClosed.filter((folder) => folder !== path);
    expanded = [...expanded, path];
    try {
      await loadDirectories(path, true);
    } catch {
      expanded = expanded.filter((folder) => folder !== path);
      error = true;
    }
  }

  async function refresh() {
    busy = true;
    error = false;
    try {
      const refreshed = new Map<string, Folder[]>();
      refreshed.set('.', await fetchDirectories('.'));
      const wanted = folderPath;
      const segments = wanted && wanted !== '.' ? wanted.split('/') : [];
      const reopened = ['.'];
      let restored = '.';
      for (const segment of segments) {
        const path = restored === '.' ? segment : restored + '/' + segment;
        const siblings = refreshed.get(restored) ?? (await fetchDirectories(restored));
        refreshed.set(restored, siblings);
        if (!siblings.some((child) => child.folder === path)) break;
        if (restored !== '.') reopened.push(restored);
        restored = path;
      }
      directoryRequests = new Map();
      directories = refreshed;
      expanded = reopened;
      explicitlyClosed = restored === '.' ? [] : [restored];
      if (wanted && restored !== wanted) selectFolder(restored);
    } catch {
      error = true;
    } finally {
      busy = false;
    }
  }
  let actionsVisible = $state(false);
  let idleTimer: ReturnType<typeof setTimeout>;
  function hideActions() {
    clearTimeout(idleTimer);
    actionsVisible = false;
  }
  function showActions() {
    clearTimeout(idleTimer);
    actionsVisible = true;
    idleTimer = setTimeout(hideActions, 2000);
  }
  onMount(() => {
    void initialize();
    return () => clearTimeout(idleTimer);
  });
  $effect(() => {
    if (active) viewer?.focus({ preventScroll: true });
  });

  function keydown(e: KeyboardEvent) {
    if (!active || e.isComposing || e.defaultPrevented) return;
    if (e.key === 'Escape' && document.fullscreenElement === viewer) {
      e.preventDefault();
      void document.exitFullscreen();
      return;
    }
    if (
      !folderPath ||
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      (e.target instanceof Element &&
        e.target.closest(
          'select,input:not(.viewer-pager),textarea,[contenteditable=true],[role=dialog]',
        ))
    )
      return;
    switch (e.key) {
      case 'Enter':
        if (
          !name ||
          e.shiftKey ||
          (e.target instanceof Element && e.target.closest('button,a[href]'))
        )
          return;
        if (!e.repeat) void fullscreen();
        break;
      case 'ArrowLeft':
        stepFile(-1);
        break;
      case 'ArrowRight':
        stepFile(1);
        break;
      case 'ArrowUp':
        stepFolder(-1);
        break;
      case 'ArrowDown':
        stepFolder(1);
        break;
      default:
        return;
    }
    e.preventDefault();
  }
  async function fullscreen() {
    if (document.fullscreenElement === viewer) await document.exitFullscreen();
    else if (document.fullscreenEnabled) await viewer.requestFullscreen();
  }
  $effect(() => {
    const selected = url;
    imageError = false;
    if (!details || !selected) return;
    const controller = new AbortController();
    metadata = $t('viewer.loading');
    const empty = $t('viewer.no_metadata');
    const failed = $t('viewer.error');
    (async () => {
      try {
        const res = await fetch(selected + '&metadata=true', { signal: controller.signal });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted)
          metadata =
            Object.entries(data)
              .map(([key, value]) => {
                if (typeof value === 'string') {
                  try {
                    value = JSON.parse(value);
                  } catch {
                    /* Plain text metadata. */
                  }
                }
                return (
                  key + '\n' + (typeof value === 'string' ? value : JSON.stringify(value, null, 2))
                );
              })
              .join('\n\n') || empty;
      } catch {
        if (!controller.signal.aborted) metadata = failed;
      }
    })();
    return () => controller.abort();
  });
</script>

<svelte:window onkeydown={keydown} />
<section
  bind:this={viewer}
  class="viewer"
  style:display={active ? undefined : 'none'}
  tabindex="-1"
>
  {#if error || imagesError}<p role="alert">{$t('viewer.error')}</p>{/if}
  <div class="stage">
    <nav class="rail border-end">
      <button
        class:active={treeOpen}
        aria-expanded={treeOpen}
        title={$t('viewer.folder')}
        aria-label={$t('viewer.folder')}
        onclick={() => {
          treeOpen = !treeOpen;
          if (treeOpen && !directories.has('.') && !busy) void refresh();
        }}><FolderTree size={20} /></button
      >
    </nav>
    {#if treeOpen}
      <aside class="border-end">
        <div class="d-flex align-items-center justify-content-between gap-2">
          <strong>{$t('viewer.folder')}</strong>
          <button
            class="btn btn-outline-secondary"
            aria-label={$t('viewer.refresh_tree')}
            title={$t('viewer.refresh_tree')}
            onclick={() => void refresh()}
            disabled={busy}><RefreshCw size={16} /></button
          >
        </div>
        {@render sortMenu(folderSort, (v) => (folderSort = v))}
        {@render folderRow('.', 0)}
      </aside>
    {/if}
    <div class="image-column">
      <div
        class="photo"
        role="group"
        aria-label={name ?? $t('viewer.pager')}
        onpointerenter={showActions}
        onpointermove={showActions}
        onpointerleave={hideActions}
        onpointerdown={showActions}
      >
        {#if name}
          {#key url}<img
              src={url}
              alt={name}
              ondblclick={fullscreen}
              onerror={() => (imageError = true)}
            />{/key}
          <div class="image-actions" class:visible={actionsVisible}>
            {#if document.fullscreenEnabled}<button
                class="btn btn-dark"
                aria-label={$t('viewer.fullscreen')}
                title={$t('viewer.fullscreen')}
                onclick={fullscreen}><Maximize size={16} /></button
              >{/if}
            <button class="btn btn-dark" disabled={transferring || !appState.comfyUiState.available} onclick={transfer}>
              <Send size={16} />
              {$t('imageinfo.send_to_comfyui')}
            </button>
          </div>
          {#if imageError}<span>{$t('viewer.error')}</span>{/if}
        {:else}<span
            >{initializing || busy || imagesBusy ? $t('viewer.loading') : $t('viewer.empty')}</span
          >{/if}
      </div>
      {#if name}
        <div class="pager-row">
          <input
            class="viewer-pager form-range"
            type="range"
            min="1"
            max={files.length}
            value={index + 1}
            disabled={files.length < 2}
            aria-label={$t('viewer.pager')}
            aria-valuetext={`${index + 1} / ${files.length}`}
            oninput={(e) => (selected = files[e.currentTarget.valueAsNumber - 1].name)}
          /><span>{index + 1} / {files.length}</span>
        </div>
      {/if}
    </div>
    {#if panel}
      <aside class="border-start">
        {#if panel === 'thumbs'}
          <div class="d-flex align-items-center justify-content-between gap-2">
            <strong>{$t('viewer.thumbs')}</strong>
            <button
              class="btn btn-outline-secondary"
              aria-label={$t('viewer.refresh_images')}
              title={$t('viewer.refresh_images')}
              disabled={!folderPath || imagesBusy}
              onclick={() => refreshVersion++}><RefreshCw size={16} /></button
            >
          </div>
          {@render sortMenu(imageSort, sortImages)}
          <div class="thumbs">
            {#each files as file (file.name)}
              <button
                class:active={name === file.name}
                aria-pressed={name === file.name}
                title={file.name}
                onclick={() => (selected = file.name)}
              >
                <img loading="lazy" alt="" src={imageUrl(file) + '&thumbnail=true'} />
                <span>{file.name}</span>
              </button>
            {/each}
          </div>
        {:else}<strong>{$t('viewer.metadata')}</strong>
          <pre>{name ? metadata : $t('viewer.no_metadata')}</pre>{/if}
      </aside>
    {/if}
    <nav class="rail border-start">
      <button
        class:active={panel === 'thumbs'}
        title={$t('viewer.thumbs')}
        aria-label={$t('viewer.thumbs')}
        aria-expanded={panel === 'thumbs'}
        onclick={() => (panel = panel === 'thumbs' ? null : 'thumbs')}><Images size={20} /></button
      >
      <button
        class:active={details}
        title={$t('viewer.metadata')}
        aria-label={$t('viewer.metadata')}
        aria-expanded={details}
        onclick={() => (panel = details ? null : 'meta')}><Info size={20} /></button
      >
    </nav>
  </div>
  <footer>{name ? folderPath + '/' + name : folderPath} <small>{$t('viewer.keys')}</small></footer>
</section>

{#snippet sortMenu(value: Sort, change: (v: Sort) => void)}
  <select
    class="form-select form-select-sm my-2"
    aria-label={$t('viewer.sort')}
    {value}
    onchange={(e) => change(e.currentTarget.value as Sort)}
  >
    {#each ['newest', 'oldest', 'az', 'za'] as mode}<option value={mode}
        >{$t('viewer.' + mode)}</option
      >{/each}
  </select>
{/snippet}

{#snippet folderRow(path: string, depth: number)}
  {@const empty = path !== '.' && directories.get(path)?.length === 0}
  {@const open = expanded.includes(path) || (empty && !explicitlyClosed.includes(path))}
  <div class="folder-row" style:padding-inline-start={depth * 12 + 'px'}>
    <button
      aria-expanded={open}
      aria-label={path}
      disabled={busy}
      onclick={() => void toggleFolder(path, open)}
    >
      {#if open}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
    </button>
    <button
      class="folder-name"
      class:active={folderPath === path}
      title={path}
      disabled={busy}
      onclick={() => selectFolder(path)}
      >{path === '.' ? $t('viewer.root') : path.split('/').at(-1)}</button
    >
  </div>
  {#if open}
    {#if !error && !directories.has(path)}
      <p class="small text-body-secondary ps-3 mb-1">{$t('viewer.loading')}</p>
    {/if}
    {#each sortedChildren(path) as item (item.folder)}
      {@render folderRow(item.folder, depth + 1)}
    {/each}
  {/if}
{/snippet}

<style>
  .viewer {
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--bs-body-bg);
  }
  select {
    max-width: min(45vw, 30rem);
  }
  .stage {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .pager-row {
    display: flex;
    align-items: center;
    padding-inline-end: 0.75rem;
    gap: 0.25rem;
  }
  .pager-row span {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .image-actions {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    display: flex;
    gap: 0.25rem;
    opacity: 0;
    pointer-events: none;
  }
  .image-actions.visible,
  .image-actions:has(:focus-visible) {
    opacity: 1;
    pointer-events: auto;
  }
  .photo {
    position: relative;
    min-height: 0;
    flex: 1;
    min-width: 0;
    background: #18191b;
    display: grid;
    place-items: center;
    color: white;
  }
  .image-column {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .viewer-pager {
    margin: 0.35rem 0;
    padding: 0 0.75rem;
  }
  .photo img {
    width: 100%;
    height: 100%;
    min-height: 0;
    object-fit: contain;
    grid-area: 1/1;
  }
  .photo span {
    grid-area: 1/1;
  }
  aside {
    width: clamp(7rem, 19vw, 22rem);
    overflow: auto;
    padding: 1rem;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  footer,
  p {
    padding: 0.5rem 1rem;
    overflow-wrap: anywhere;
  }
  small {
    float: right;
    color: var(--bs-secondary-color);
  }
  .rail {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.25rem;
  }
  .rail button,
  .folder-row button,
  .thumbs button {
    background: transparent;
    color: inherit;
    border: 0;
    border-radius: 0.25rem;
  }
  .rail button {
    padding: 0.5rem;
  }
  .viewer button.active {
    background: var(--bs-primary-bg-subtle);
    color: var(--bs-primary-text-emphasis);
  }
  .folder-row {
    display: flex;
    align-items: center;
  }
  .folder-name {
    flex: 1;
    text-align: start;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .thumbs {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 5rem), 1fr));
    gap: 0.4rem;
  }
  .thumbs button {
    min-width: 0;
    padding: 0.25rem;
  }
  .thumbs img {
    width: 100%;
    aspect-ratio: 1;
    object-fit: contain;
  }
  .thumbs span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.8rem;
  }
</style>
