<script lang="ts">
  import { onDestroy } from 'svelte';
  import jQuery from 'jquery';
  import { appState } from '@/states/app-state.svelte';
  import type { ComfyGridWidget } from '@/states/model-state.svelte';
  import type { Model, ModelTypes } from '@/states/storage-state.svelte';
  import { COMFY_NODE_MODE } from '@/types/model-shared';
  import { acceptsUnlistedValue } from '@/utils/combo';
  import { getCachedItemSet, getCachedSearchIndex } from '@/utils/search-index-cache';

  type ComboWidget = ComfyGridWidget<
    string | number,
    {
      values: (string | number)[];
      fixed_values: (string | number)[];
    }
  >;

  let {
    widget,
    select,
    modelDir,
    modelSubdirs,
    isValidOverride = undefined,
    handleInput,
  }: {
    widget: ComboWidget;
    select: readonly (string | number)[];
    modelDir?: ModelTypes;
    modelSubdirs?: string[];
    isValidOverride?: boolean;
    handleInput: (
      e: CustomEvent,
      widget: ComfyGridWidget<string | number, unknown>,
      model?: Model,
    ) => void;
  } = $props();

  let inputDomEl = $state<HTMLInputElement>()!;
  let ddEl = $state<HTMLElement>()!;
  let showAllOnNextSearch = false;

  const storageState = appState.storageState;
  const popoverState = appState.popoverState;
  const workspaceState = appState.workspaceState;

  const showNsfw = $derived(appState.optionState.get('ComfyGrid.ui.show_nsfw'));
  const itemSet = $derived(getCachedItemSet(select));
  const selectionValid = $derived(widget.node.selectionValidity?.[widget.id]);

  const isValid = $derived.by(() => {
    if (isValidOverride !== undefined) return isValidOverride;
    if (selectionValid !== undefined) return selectionValid;
    const strValue = String(widget.value);
    return itemSet.has(strValue) || acceptsUnlistedValue(strValue, widget.options?.fixed_values);
  });

  let isAutoCompleteInitialized = false;
  let cleanupAutoComplete: (() => void) | undefined;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;

  function initAutoComplete() {
    if (isAutoCompleteInitialized || !inputDomEl) return;
    isAutoCompleteInitialized = true;

    const inputEl = jQuery(inputDomEl);
    inputEl.autoComplete({
      resolver: 'custom',
      bootstrapVersion: '4',
      minLength: 0,
      events: {
        search: function (query: string, callback: (results: string[]) => void) {
          const cachedIndex = getCachedSearchIndex(select);
          if (showAllOnNextSearch) {
            showAllOnNextSearch = false;
            cachedIndex.indexer.resetQuery();
            callback(cachedIndex.sortedItems.slice(0, 200));
            return;
          }

          callback(cachedIndex.indexer.search(query).slice(0, 200));
        },
      },
    });

    inputEl.on('autocomplete.dd.shown', () => {
      if (!ddEl) {
        ddEl = inputDomEl.parentElement?.querySelector<HTMLElement>(
          '.bootstrap-autocomplete.dropdown-menu',
        ) as HTMLElement;
        if (ddEl) {
          ddEl.onmousemove = handleMouseMove;
        }
      }
      teleportDropdown();

      if (ddEl && inputDomEl.value) {
        const items = ddEl.querySelectorAll<HTMLElement>('.dropdown-item');
        for (const item of items) {
          if (item.textContent === inputDomEl.value) {
            if (scrollTimer !== undefined) clearTimeout(scrollTimer);
            scrollTimer = setTimeout(() => {
              scrollTimer = undefined;
              item.scrollIntoView({ behavior: 'instant', block: 'start' });
            }, 0);
            break;
          }
        }
      }
    });

    inputEl.on('autocomplete.dd.hidden', () => {
      popoverState.hidePopover();
    });

    inputEl.on('autocomplete.select', handleChanged);

    const handleScrollOrResize = () => {
      if (ddEl) repositionDropdown();
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    // bootstrap-autocomplete has no destroy API; dispose the resources we own.
    cleanupAutoComplete = () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      if (scrollTimer !== undefined) {
        clearTimeout(scrollTimer);
        scrollTimer = undefined;
      }
      if (ddEl) {
        if (popoverState.targetElement && ddEl.contains(popoverState.targetElement)) {
          popoverState.hidePopover();
        }
        ddEl.onmousemove = null;
        jQuery(ddEl).remove();
        ddEl = undefined;
      }
      inputEl.off().removeData('autoComplete');
      isAutoCompleteInitialized = false;
    };
  }

  function teleportDropdown() {
    if (!ddEl) return;
    document.body.appendChild(ddEl);
    repositionDropdown();
  }

  function repositionDropdown() {
    const rect = inputDomEl?.getBoundingClientRect();
    if (rect && ddEl) {
      const dropdownHeight = ddEl.offsetHeight || 400;
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;

      if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
        ddEl.style.top = `${rect.top - dropdownHeight}px`;
      } else {
        ddEl.style.top = `${rect.bottom}px`;
      }
      ddEl.style.left = `${rect.left}px`;
    }
  }

  let originalValue: string | number = '';

  function handleFocus() {
    initAutoComplete();
    originalValue = widget.value;
  }

  function handleClick() {
    initAutoComplete();
    if (isValid) {
      showAllOnNextSearch = true;
    } else {
      const lowerQuery = String(inputDomEl?.value ?? '').toLowerCase();
      const cachedIndex = getCachedSearchIndex(select);
      const hasPartialMatch = cachedIndex.indexer.search(lowerQuery).length > 0;
      showAllOnNextSearch = !hasPartialMatch;
    }
    jQuery(inputDomEl).autoComplete('show');
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      widget.value = originalValue;
      if (inputDomEl) inputDomEl.value = String(originalValue);
      if (isAutoCompleteInitialized) {
        jQuery(inputDomEl).autoComplete('hide');
      }
      inputDomEl.blur();
    }
  }

  function handleChanged() {
    if (inputDomEl && inputDomEl.value !== widget.value) {
      handleInput(
        new CustomEvent('autocompleteChange', {
          detail: { value: inputDomEl.value },
          bubbles: true,
        }),
        widget,
      );
      popoverState.hidePopover();
    }
  }

  function handleMouseMove(e: Event) {
    if (modelDir !== 'models') {
      return;
    }
    const item = (e.target as HTMLElement).closest('.dropdown-item') as HTMLElement;
    if (!item) {
      popoverState.hidePopover();
    } else {
      const model = storageState.findModel(modelDir, modelSubdirs!, item.innerText);
      if (model && (showNsfw || !model.nsfw)) {
        popoverState.showModelPopover(item, model, modelDir);
      }
    }
  }

  onDestroy(() => {
    cleanupAutoComplete?.();
    cleanupAutoComplete = undefined;
  });

  $effect(() => {
    // Built-in selections are tracked by the node. Extensions can supply their own validation.
    if (selectionValid !== undefined) return;
    if (widget.node.mode === COMFY_NODE_MODE.NORMAL && !isValid) {
      workspaceState.addErrorWidget(widget.node.id, widget.id);
    } else {
      workspaceState.deleteErrorWidget(widget.node.id, widget.id);
    }
  });

  $effect(() => {
    const stringVal = widget.value != null ? String(widget.value) : '';
    if (inputDomEl && document.activeElement !== inputDomEl && inputDomEl.value !== stringVal) {
      inputDomEl.value = stringVal;
    }
  });
</script>

<input
  id={widget.id}
  class="form-control autoCompleteForm"
  class:is-invalid={widget.node.mode === COMFY_NODE_MODE.NORMAL && !isValid}
  autocomplete="off"
  data-name={widget.name}
  bind:value={widget.value}
  onblur={handleChanged}
  onfocus={handleFocus}
  onclick={handleClick}
  onkeydown={handleKeyDown}
  bind:this={inputDomEl}
/>

<style lang="scss">
  :global(.bootstrap-autocomplete.dropdown-menu) {
    max-height: 400px;
    overflow-y: scroll;
    width: max-content !important;
  }
</style>
