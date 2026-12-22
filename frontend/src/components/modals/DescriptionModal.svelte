<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Globe,
    Heart,
    Link,
    Pencil,
    Plus,
    RotateCw,
    Save,
    Star,
    Trash2,
    X,
  } from '@lucide/svelte';
  import { DropdownMenu } from 'bits-ui';
  import { Modal } from 'bootstrap';
  import DOMPurify from 'dompurify';
  import beautify from 'js-beautify';
  import { marked } from 'marked';
  import { comfyGridApiClient } from '@/api/api-client';
  import { fetchModelDetails } from '@/services/models-service';
  import { appState } from '@/states/app-state.svelte';
  import { renderMixedDescription } from '@/utils/model-description';
  import NoPreview from '../common/NoPreview.svelte';

  let modalElement = $state<HTMLDivElement>();
  let bsModal = $state<Modal | null>(null);
  let fetchedUnsaved = $state(false);
  let isFetching = $state(false);
  let isSaving = $state(false);
  let saved = $state(false);
  let isNavigating = $state(false);
  let destroyed = false;

  onDestroy(() => {
    destroyed = true;
  });

  const descriptionState = appState.descriptionModalState;
  const model = $derived(descriptionState.model);
  const subdirs = $derived(descriptionState.subdirs);
  const models = $derived(descriptionState.models);
  const modelIndex = $derived(model ? models.indexOf(model) : -1);

  let tempPreviewUrl = $state<string | undefined>();
  let tempDescription = $state('');
  let tempUrl = $state<string | undefined>();
  let tempNsfw = $state(false);
  let tempRate = $state<number | undefined>();
  let tempFavorite = $state(false);
  let tempTrainedWords = $state<string[]>([]);
  let isEditingDescription = $state(false);
  let fetchedImages = $state<string[]>([]);
  let selectedImageIndex = $state(0);

  DOMPurify.addHook('afterSanitizeAttributes', function (node) {
    if ('target' in node) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });

  $effect(() => {
    if (!modalElement) return;
    bsModal = Modal.getOrCreateInstance(modalElement);

    const handleShown = () => {
      const modals = document.querySelectorAll('.modal.show');
      if (modals.length > 1) {
        const zIndex = 1050 + 10 * modals.length;
        modalElement!.style.zIndex = zIndex.toString();
        const backdrops = document.querySelectorAll<HTMLElement>('.modal-backdrop.show');
        if (backdrops.length > 0) {
          backdrops[backdrops.length - 1].style.zIndex = (zIndex - 1).toString();
        }
      }
    };

    const handleHide = () => descriptionState.close();

    modalElement.addEventListener('shown.bs.modal', handleShown);
    modalElement.addEventListener('hide.bs.modal', handleHide);
    return () => {
      modalElement!.removeEventListener('shown.bs.modal', handleShown);
      modalElement!.removeEventListener('hide.bs.modal', handleHide);
    };
  });

  $effect(() => {
    if (!bsModal) return;
    // Only a new editing session should reset the form, not model cache updates.
    void descriptionState.sessionId;
    untrack(() => {
      fetchedUnsaved = false;
      isFetching = false;
      isSaving = false;
      saved = false;
      isNavigating = false;
      if (model) {
        tempPreviewUrl = undefined;
        tempDescription = model.description ?? '';
        tempUrl = model.url || undefined;
        tempNsfw = model.nsfw ?? false;
        tempRate = model.rate;
        tempFavorite = model.favorite ?? false;
        tempTrainedWords = [...(model.trainedWords ?? [])];
        isEditingDescription = false;
        fetchedImages = [];
        selectedImageIndex = 0;
        bsModal!.show();
      } else {
        bsModal!.hide();
      }
    });
  });

  function isCurrentSession(sessionId: number) {
    return !destroyed && descriptionState.sessionId === sessionId;
  }

  function handleClose() {
    descriptionState.close();
  }

  function hasChanges() {
    return (
      model &&
      (fetchedUnsaved ||
        tempPreviewUrl !== undefined ||
        tempDescription !== (model.description ?? '') ||
        tempUrl !== (model.url || undefined) ||
        tempNsfw !== (model.nsfw ?? false) ||
        tempRate !== model.rate ||
        tempFavorite !== (model.favorite ?? false) ||
        JSON.stringify(tempTrainedWords) !== JSON.stringify(model.trainedWords ?? []))
    );
  }

  const saveState = $derived(
    isSaving ? 'saving' : hasChanges() ? 'dirty' : saved ? 'saved' : 'clean',
  );

  $effect(() => {
    if (!saved) return;
    if (saveState === 'dirty') {
      saved = false;
      return;
    }
    const timer = setTimeout(() => (saved = false), 1800);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!model) return;
    function handleShortcut(event: KeyboardEvent) {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 's'
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !event.isComposing && saveState === 'dirty') void handleSave();
    }
    // Capture before the global gallery shortcut, including when focus is in the editor.
    window.addEventListener('keydown', handleShortcut, true);
    return () => window.removeEventListener('keydown', handleShortcut, true);
  });

  function selectModel() {
    const select = descriptionState.onSelect;
    if (!model || !select || isSaving || isFetching || isNavigating) return;
    if (hasChanges() && !confirm('Discard unsaved changes and select this model?')) return;
    const selected = model;
    handleClose();
    select(selected);
  }

  async function moveModel(direction: number) {
    const target = models[modelIndex + direction];
    if (!target || isFetching || isSaving || isNavigating) return;
    if (hasChanges() && !confirm('Discard unsaved changes and switch models?')) return;
    const session = descriptionState.sessionId;
    isNavigating = true;
    try {
      await fetchModelDetails(target);
      if (!isCurrentSession(session)) return;
      if (!target.retrieved) {
        alert('Failed to load model info.');
        return;
      }
      descriptionState.show(target, subdirs, models, descriptionState.onSelect);
    } finally {
      if (isCurrentSession(session)) isNavigating = false;
    }
  }

  function cleanHtml(html: string): string {
    return html
      .replace(/<p>\s*(<br\s*\/?>|&nbsp;|\s)*<\/p>/gi, '')
      .replace(/(<br\s*\/?>\s*){3,}/gi, '<br><br>');
  }

  function formatDescriptionHtml(raw: string): string {
    if (!raw) return '';
    const hasHtmlTags =
      /<\/?(p|div|br|h[1-6]|ul|ol|li|table|tr|td|blockquote|section|article)\b/i.test(raw);
    const html = hasHtmlTags ? raw : (marked.parse(raw) as string);
    const cleaned = cleanHtml(html);
    return beautify.html(cleaned, {
      indent_size: 2,
      wrap_line_length: 0,
    });
  }

  function renderDescription(text: string): string {
    if (!text) return '';
    // Previously saved model cards can start with Markdown and end with an HTML table.
    if (/^\s*#{1,6}[ \t]+/.test(text)) {
      return DOMPurify.sanitize(marked.parse(text, { async: false })) as string;
    }
    const hasHtmlTags =
      /<\/?(p|div|br|h[1-6]|ul|ol|li|table|tr|td|blockquote|section|article|span|a|b|strong|i|em)\b/i.test(
        text,
      );
    const format = model?.descriptionFormat;
    const html =
      format === 'html' || hasHtmlTags
        ? renderMixedDescription(text, format === 'md')
        : (marked.parse(text) as string);
    return DOMPurify.sanitize(html) as string;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function applyFetchedData(data: any, sourceUrl: string) {
    if (!data.model) {
      data.model = { nsfw: false };
    }
    if (!data.trainedWords) {
      data.trainedWords = [];
    }

    const imgUrls = (data.images ?? [])
      .filter(
        (image: Record<string, string>) => (image.type === 'image' || !image.type) && image.url,
      )
      .map((image: Record<string, string>) => image.url);

    if (imgUrls.length > 0) {
      fetchedImages = imgUrls;
      selectedImageIndex = 0;
      tempPreviewUrl = imgUrls[0];
    }

    tempNsfw = data.model?.nsfw ?? false;

    let rawWords = data.trainedWords;
    if (!rawWords || rawWords.length === 0) rawWords = data.trainedWord;
    const fetchedWords: string[] = Array.isArray(rawWords) ? rawWords : [];

    if (data.description) {
      // Hugging Face cards are Markdown with optional HTML blocks. Formatting
      // them as HTML first destroys Markdown line breaks and code indentation.
      if (/^https?:\/\/(?:www\.)?huggingface\.co\//i.test(sourceUrl)) {
        tempDescription =
          model?.descriptionFormat === 'md'
            ? data.description
            : marked.parse(data.description, { async: false });
      } else {
        tempDescription = formatDescriptionHtml(data.description);
      }
    }

    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const mergedWords = new Set<string>();

    for (const w of fetchedWords) {
      mergedWords.add(w);
    }

    for (const w of tempTrainedWords) {
      mergedWords.add(w);
    }

    tempTrainedWords = Array.from(mergedWords);
  }

  function promptModelUrl(current = '') {
    return prompt('Enter Model URL:', current)
      ?.trim()
      .replace(/^(https?:\/\/(?:[\w-]+\.)*civitai\.(?:com|red|green))\/{2,}(?=models\/)/i, '$1/');
  }

  async function handleFetch() {
    if (!model || isFetching || isSaving) return;
    const sessionId = descriptionState.sessionId;
    const urlToFetch = tempUrl?.trim();
    if (!urlToFetch) return;

    isFetching = true;
    try {
      const res = await comfyGridApiClient.postFetchInfo(urlToFetch);
      if (!isCurrentSession(sessionId)) return;
      if (!res.ok) {
        const detail = res.json?.error ?? res.json?.detail;
        const reason = Array.isArray(detail) ? detail.map((item) => item.msg).join(', ') : detail;
        throw new Error(`HTTP ${res.status}${reason ? '\n' + reason : ''}`);
      }
      applyFetchedData(res.json, urlToFetch);
      fetchedUnsaved = true;
    } catch (e) {
      if (!isCurrentSession(sessionId)) return;
      console.error(e);
      alert(`Failed to fetch model info.\n\n${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (isCurrentSession(sessionId)) isFetching = false;
    }
  }

  function siteName(url: string) {
    try {
      const host = new URL(url).hostname.replace(/^www[.]/, '');
      if (host === 'civitai.com') return 'Civitai';
      if (host === 'civitai.red') return 'Civitai.red';
      if (host === 'huggingface.co') return 'Hugging Face';
      return host || 'Model URL';
    } catch {
      return 'Model URL';
    }
  }

  function handleEditUrl() {
    const url = promptModelUrl(tempUrl);
    if (!url || url === tempUrl) return;
    if (!/^https?:[/][/]/i.test(url) || !URL.canParse(url)) {
      alert('Enter a valid HTTP or HTTPS URL.');
      return;
    }
    tempUrl = url;
    return handleFetch();
  }

  function removeUrl() {
    tempUrl = undefined;
  }

  async function handleSave() {
    if (!model || isSaving || isFetching || isNavigating) return;
    const sessionId = descriptionState.sessionId;
    const targetModel = model;
    saved = false;
    isSaving = true;
    try {
      const payload = {
        description: tempDescription,
        url: tempUrl,
        nsfw: tempNsfw,
        rate: tempRate,
        favorite: tempFavorite,
        trainedWords: [...tempTrainedWords],
        previewUrl: tempPreviewUrl,
      };

      const apiRes = await comfyGridApiClient.postModelInfo(targetModel.full_path, {
        ...payload,
        url: payload.url ?? null,
      });
      if (!apiRes.ok) {
        throw new Error('Failed to save model info');
      }
      if (payload.previewUrl) {
        const ext = isVideoFile(payload.previewUrl) ? '.preview.mp4' : '.preview.png';
        let relPath = targetModel.full_path.replace(/^models[/\\]/i, '');
        const lastDotIndex = relPath.lastIndexOf('.');
        if (lastDotIndex !== -1) {
          relPath = relPath.substring(0, lastDotIndex);
        }
        targetModel.preview = relPath + ext;
      }
      targetModel.description = payload.description;
      targetModel.has_description = true;
      targetModel.url = payload.url;
      targetModel.nsfw = payload.nsfw;
      targetModel.rate = payload.rate;
      targetModel.favorite = payload.favorite;
      targetModel.trainedWords = [...payload.trainedWords];
      targetModel.modified = Date.now();
      if (isCurrentSession(sessionId)) {
        if (tempPreviewUrl === payload.previewUrl) tempPreviewUrl = undefined;
        fetchedUnsaved = false;
        saved = true;
      }
    } catch (e) {
      console.error(e);
      if (isCurrentSession(sessionId)) alert(e);
    } finally {
      if (isCurrentSession(sessionId)) isSaving = false;
    }
  }

  function inputImageUrl() {
    const url = window.prompt('Enter image URL for preview:', tempPreviewUrl || '');
    if (url) {
      tempPreviewUrl = url;
    }
  }

  function loadOriginal(image: HTMLImageElement, url: string | undefined) {
    if (!url) return;
    const original = new Image();
    original.src = url;
    original.decode().then(
      () => {
        if (image.isConnected) image.src = url;
      },
      () => {
        // Keep the thumbnail if the original is unavailable or cannot be decoded.
      },
    );
    return {
      destroy() {
        original.removeAttribute('src');
      },
    };
  }

  function isVideoFile(url?: string): boolean {
    if (!url) return false;
    const cleanUrl = url.split('?')[0].toLowerCase();
    return ['.mp4', '.webm', '.m4v', '.ogv', '.mov'].some((ext) => cleanUrl.endsWith(ext));
  }
</script>

<div class="modal" tabindex="-1" aria-hidden="true" bind:this={modalElement}>
  <div
    class="modal-dialog modal-xl modal-dialog-centered modal-dialog-scrollable"
    class:browsing={modelIndex >= 0}
  >
    {#if modelIndex >= 0}
      <button
        type="button"
        class="btn btn-light model-nav previous"
        aria-label="Previous model"
        disabled={modelIndex === 0 || isFetching || isSaving || isNavigating}
        onclick={() => moveModel(-1)}
      >
        <ChevronLeft size={26} />
      </button>
      <button
        type="button"
        class="btn btn-light model-nav next"
        aria-label="Next model"
        disabled={modelIndex === models.length - 1 || isFetching || isSaving || isNavigating}
        onclick={() => moveModel(1)}
      >
        <ChevronRight size={26} />
      </button>
    {/if}
    <div class="modal-content" inert={isNavigating}>
      {#if model}
        <div class="modal-header gap-2">
          <div class="modal-title h5 d-flex align-items-center gap-2" style="min-width: 0;">
            <button
              type="button"
              class="btn p-0 border-0 d-flex"
              title={tempFavorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-label="Favorite"
              aria-pressed={tempFavorite}
              onclick={() => (tempFavorite = !tempFavorite)}
            >
              {#if tempFavorite}
                <Heart size={18} class="text-danger" fill="currentColor" />
              {:else}
                <Heart size={18} />
              {/if}
            </button>
            <span class="text-truncate" title={model.name}>{model.name}</span>
            {#if tempUrl}
              <div class="btn-group btn-group-sm flex-shrink-0">
                <a
                  href={tempUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="btn btn-outline-secondary d-flex align-items-center gap-1"
                  title={tempUrl}
                >
                  <span class="text-truncate" style="max-width: 20vw">{siteName(tempUrl)}</span>
                  <Globe size={14} />
                </a>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger
                    class="btn btn-outline-secondary d-flex align-items-center px-1"
                    aria-label="Model URL options"
                    title="Model URL options"
                    disabled={isFetching || isSaving}
                  >
                    {#if isFetching}
                      <span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
                      <span class="visually-hidden" role="status">Loading...</span>
                    {:else}
                      <ChevronDown size={16} />
                    {/if}
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal to={modalElement}>
                    <DropdownMenu.Content
                      class="dropdown-menu show cg-menu"
                      align="center"
                      sideOffset={4}
                      preventScroll={false}
                    >
                      <DropdownMenu.Item class="dropdown-item cg-menu-item" onSelect={handleFetch}>
                        <RotateCw size={16} /> Refresh Info
                      </DropdownMenu.Item>
                      <DropdownMenu.Item
                        class="dropdown-item cg-menu-item"
                        onSelect={handleEditUrl}
                      >
                        <Link size={16} /> Edit URL
                      </DropdownMenu.Item>
                      <DropdownMenu.Separator class="dropdown-divider" />
                      <DropdownMenu.Item
                        class="dropdown-item cg-menu-item text-danger"
                        onSelect={removeUrl}
                      >
                        <Trash2 size={16} /> Remove URL
                      </DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
            {:else}
              <button
                type="button"
                class="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1 flex-shrink-0"
                onclick={handleEditUrl}
                disabled={isSaving || isFetching}
              >
                <Plus size={14} /> Add URL
              </button>
            {/if}
          </div>
          <div class="ms-auto d-flex align-items-center gap-1 flex-shrink-0 pe-2 border-end">
            <span title="Save model info (Ctrl+S)" class="d-flex">
              <button
                type="button"
                class="btn btn-sm btn-icon"
                class:btn-primary={saveState === 'dirty' || isSaving}
                class:btn-outline-secondary={saveState === 'clean'}
                class:btn-success={saveState === 'saved'}
                aria-label="Save model info"
                aria-keyshortcuts="Control+S Meta+S"
                onclick={handleSave}
                disabled={saveState !== 'dirty' || isFetching || isNavigating}
              >
                {#if isSaving}
                  <span class="spinner-border spinner-border-sm" aria-hidden="true"></span>
                {:else if saveState === 'saved'}
                  <Check size={16} />
                {:else}
                  <Save size={16} />
                {/if}
              </button>
            </span>
            <span class="visually-hidden" role="status"
              >{isSaving ? 'Saving...' : saveState === 'saved' ? 'Saved' : ''}</span
            >
          </div>
          <button
            type="button"
            class="btn-close ms-0"
            title="Close"
            aria-label="Close"
            onclick={handleClose}
          ></button>
        </div>
        <div class="modal-body">
          <div class="d-flex gap-3">
            <div class="vstack flex-grow-1" style="min-width: 0;">
              <div class="mb-1 d-flex align-items-center justify-content-between">
                <div class="form-check">
                  <input
                    class="form-check-input"
                    type="checkbox"
                    role="switch"
                    id="nsfwSwitch"
                    bind:checked={tempNsfw}
                  />
                  <label class="form-check-label" for="nsfwSwitch">NSFW</label>
                </div>

                <div class="d-flex">
                  {#each [1, 2, 3, 4, 5] as star, i (i)}
                    <!-- svelte-ignore a11y_click_events_have_key_events -->
                    <!-- svelte-ignore a11y_no_static_element_interactions -->
                    <span
                      style="cursor: pointer;"
                      class="me-1"
                      onclick={() => (tempRate = tempRate === star ? undefined : star)}
                    >
                      {#if tempRate && tempRate >= star}
                        <Star size={20} class="text-warning" fill="currentColor" />
                      {:else}
                        <Star size={20} />
                      {/if}
                    </span>
                  {/each}
                </div>
              </div>
              <div class="mb-1 vstack flex-grow-1 description">
                <label class="fs-5 mb-0 form-label fw-bold d-flex align-items-center gap-2"
                  >Description
                  <!-- svelte-ignore a11y_click_events_have_key_events -->
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <span
                    style="cursor: pointer;"
                    onclick={() => (isEditingDescription = !isEditingDescription)}
                  >
                    <Pencil size={14} class="text-secondary" />
                  </span>
                </label>
                {#if isEditingDescription}
                  <textarea
                    class="form-control flex-grow-1 font-monospace"
                    rows="10"
                    bind:value={tempDescription}></textarea>
                {:else}
                  {#key model}
                    <div class="form-control flex-grow-1 mb-0">
                      <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                      {@html renderDescription(tempDescription)}
                    </div>
                  {/key}
                {/if}
              </div>
              {#if !['checkpoints', 'unet', 'diffusion_models'].some((o) => subdirs.includes(o))}
                <div class="d-flex flex-column">
                  <!-- svelte-ignore a11y_label_has_associated_control -->
                  <label class="fs-5 mb-0 form-label fw-bold">Trained Words</label>
                  {#if tempTrainedWords}
                    {#each { length: tempTrainedWords.length }, i (i)}
                      <div class="input-group input-group-sm mb-1">
                        <input type="text" class="form-control" bind:value={tempTrainedWords[i]} />
                        <button
                          class="btn btn-danger d-flex align-items-center justify-content-center"
                          type="button"
                          onclick={() => {
                            tempTrainedWords.splice(i, 1);
                          }}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    {/each}
                  {/if}
                  <button
                    class="btn btn-sm btn-primary mt-1 d-inline-flex align-items-center gap-1"
                    onclick={() => {
                      tempTrainedWords.push('');
                    }}
                  >
                    <Plus size={16} />Add Word
                  </button>
                </div>
              {/if}
            </div>
            <div class="d-flex flex-column gap-2" style="width: 300px; min-width: 300px;">
              <div style="height: 400px;">
                {#if model.preview || tempPreviewUrl}
                  {@const path = tempPreviewUrl
                    ? ''
                    : (model.preview ?? '').split(/[/\\]/).map(encodeURIComponent).join('/')}
                  {@const currentUrl =
                    tempPreviewUrl || `/comfygrid/api/thumbnail=${path}?t=${model.modified}`}
                  {@const isVideo = isVideoFile(tempPreviewUrl || model.preview)}
                  {#if isVideo}
                    <video
                      src={currentUrl}
                      class="img-fluid rounded border h-100 object-fit-cover w-100"
                      style="min-width: 300px; cursor: pointer;"
                      loop
                      muted
                      controls
                      playsinline
                      title="Click to set image/video URL"
                      onclick={inputImageUrl}
                    >
                      <track kind="captions" />
                    </video>
                  {:else}
                    {#key currentUrl}
                      <!-- svelte-ignore a11y_click_events_have_key_events -->
                      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                      <img
                        src={currentUrl}
                        use:loadOriginal={path
                          ? `/comfygrid/api/file=models/${path}?t=${model.modified}`
                          : undefined}
                        class="img-fluid rounded border h-100 object-fit-cover w-100"
                        style="min-width: 300px; cursor: pointer;"
                        alt="Preview"
                        title="Click to set image URL"
                        onclick={inputImageUrl}
                      />
                    {/key}
                  {/if}
                {:else}
                  <!-- svelte-ignore a11y_click_events_have_key_events -->
                  <!-- svelte-ignore a11y_no_static_element_interactions -->
                  <div
                    class="w-100 h-100"
                    style="cursor: pointer;"
                    onclick={inputImageUrl}
                    title="Click to set image URL"
                  >
                    <NoPreview />
                  </div>
                {/if}
              </div>

              {#if fetchedImages.length > 1}
                <div class="d-flex align-items-center justify-content-between px-1">
                  <button
                    class="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                    onclick={(e) => {
                      e.stopPropagation();
                      selectedImageIndex =
                        (selectedImageIndex - 1 + fetchedImages.length) % fetchedImages.length;
                      tempPreviewUrl = fetchedImages[selectedImageIndex];
                    }}
                  >
                    <ChevronLeft size={16} /> Prev
                  </button>
                  <span class="text-muted small fw-bold">
                    {selectedImageIndex + 1} / {fetchedImages.length}
                  </span>
                  <button
                    class="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                    onclick={(e) => {
                      e.stopPropagation();
                      selectedImageIndex = (selectedImageIndex + 1) % fetchedImages.length;
                      tempPreviewUrl = fetchedImages[selectedImageIndex];
                    }}
                  >
                    Next <ChevronRight size={16} />
                  </button>
                </div>
              {/if}
            </div>
          </div>
        </div>
        {#if descriptionState.onSelect}
          <div class="modal-footer">
            <button
              type="button"
              class="btn btn-primary"
              onclick={selectModel}
              disabled={isSaving || isFetching || isNavigating}
            >
              Select Model
            </button>
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>

<style lang="scss">
  .browsing {
    width: calc(100% - 100px);
    margin-inline: auto;
  }
  .model-nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    padding: 0;
    width: 38px;
    height: 48px;
    /* Keep disabled arrows from passing clicks through to the modal backdrop. */
    &,
    &:disabled {
      pointer-events: auto;
    }
    &.previous {
      right: calc(100% + 6px);
    }
    &.next {
      left: calc(100% + 6px);
    }
  }
  .description {
    min-width: 0;
    :global(table) {
      width: 100%;
      margin-bottom: 1rem;
    }
    :global(th),
    :global(td) {
      border: 1px solid var(--bs-border-color);
      padding: 0.4rem 0.6rem;
      vertical-align: top;
    }
    :global(th),
    :global(pre) {
      background: var(--bs-tertiary-bg);
    }
    :global(pre) {
      padding: 0.75rem;
      border-radius: var(--bs-border-radius);
    }
    > div {
      white-space: normal;
      overflow-y: auto;
      height: 0;
      min-height: 400px;
    }
    textarea {
      white-space: pre-wrap;
      overflow-y: auto;
      height: 0;
      min-height: 400px;
    }
    :global(img) {
      max-width: 100%;
      height: auto;
      display: block;
    }
  }

  :global(.description .huggingface-gallery) {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
    gap: 1rem;
    margin-top: 1rem;
    white-space: normal;

    :global(figure) {
      margin: 0;
      padding: 0.5rem;
      border: 1px solid var(--bs-border-color);
      border-radius: var(--bs-border-radius);
      display: flex;
      flex-direction: column;
      height: 100%;

      :global(img) {
        margin-bottom: 0.5rem;
        border-radius: var(--bs-border-radius);
      }

      :global(figcaption) {
        margin-top: auto;
        color: var(--bs-body-color);

        :global(dl) {
          margin-bottom: 0;
          :global(dt) {
            font-weight: bold;
          }
          :global(dd) {
            margin-bottom: 0;
            word-break: break-word;
          }
        }
      }
    }
  }
</style>
