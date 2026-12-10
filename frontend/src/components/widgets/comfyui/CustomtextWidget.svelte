<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import AppMenu from '@/components/common/AppMenu.svelte';
  import CodeEditor from '@/components/common/CodeEditor.svelte';
  import { t } from '@/i18n/i18n';
  import { activateTabForNode, updateBoardFloatingState } from '@/services/gridstack-service';
  import { getTextCategory } from '@/services/text-widget-service';
  import { translationManager } from '@/services/translation-service.svelte';
  import {
    getTranslateSeedMode,
    getTranslateThinking,
    getWidgetTranslation,
  } from '@/services/widget-translation-service';
  import { appState } from '@/states/app-state.svelte';
  import type { ComfyGridWidget } from '@/states/model-state.svelte';
  import type { BoardId } from '@/types/board';
  import GridStackMoveButton from '../GridStackMoveButton.svelte';
  import { createGridStackMoveMenu } from '../node-layout-menu';
  import TextareaCategory from './features/TextareaCategory.svelte';

  let {
    widget,
    options,
  }: { widget: ComfyGridWidget; options: { isFloating: boolean; isTextareaOnly: boolean } } =
    $props();

  const workspaceState = appState.workspaceState;

  let textareaElement = $state<HTMLTextAreaElement>()!;

  const layout = $derived(workspaceState.layout);

  const category = $derived(getTextCategory(widget));
  const isTranslate = $derived(category === 'translate');

  function getRawInputValue(): string {
    return widget.rawValue ?? widget.value ?? '';
  }

  function setRawInputValue(value: string) {
    widget.rawValue = value;
  }

  const translation = $derived(getWidgetTranslation(widget));
  const layoutMenuItems = $derived([createGridStackMoveMenu($t, moveToBoard)]);

  $effect(() => {
    const currentTranslation = translation;
    return translationManager.registerCancellation(
      widget.id,
      currentTranslation.cancelTranslation,
      () => currentTranslation.registerOrUnregisterPending(true),
      false,
    );
  });

  function handleManualTranslate() {
    const text = getRawInputValue();
    if (text.trim()) {
      widget.isDirty = true;
      translation.triggerTranslation(text);
    }
  }

  function handleInput() {
    translation.invalidateActiveTranslation();
    widget.isDirty = true;
    if (isTranslate) {
      if (!widget.rawValue?.trim()) {
        widget.value = widget.rawValue ?? '';
        widget.updateValue();
      }
      translation.registerOrUnregisterPending();
    } else {
      widget.invalidateTranslation();
      widget.updateValue();
    }
  }

  function handleBlur() {
    if (!appState.comfyUiState.available) return;
    const timing = appState.optionState.get('ComfyGrid.ollama.translate_timing') ?? 'on_generate';
    const text = widget.rawValue ?? '';
    if (isTranslate && timing === 'on_blur' && widget.isDirty) {
      translation.triggerTranslation(text);
    }
  }

  $effect(() => {
    const currentWidget = widget;
    if (isTranslate) untrack(() => currentWidget.initializeRawValue());
  });

  $effect(() => {
    if (isTranslate) {
      translation.registerOrUnregisterPending();
    } else {
      widget.translationFailed = false;
      translationManager.unregister(widget.id);
    }
  });

  let previousOllamaConfig: string | null = null;
  let previousOllamaWidget: ComfyGridWidget | null = null;
  const currentOllamaConfig = $derived(
    `${layout.getTranslateModel(widget.id) ?? appState.optionState.get('ComfyGrid.ollama.model') ?? ''}::${layout.getTranslateSystem(widget.id) ?? appState.optionState.get('ComfyGrid.ollama.system') ?? ''}::${getTranslateSeedMode(widget)}::${getTranslateThinking(widget)}`,
  );

  $effect(() => {
    const config = currentOllamaConfig;
    const currentWidget = widget;
    untrack(() => {
      if (previousOllamaWidget && previousOllamaWidget !== currentWidget) {
        getWidgetTranslation(previousOllamaWidget).cancelTranslation();
      }
      if (
        previousOllamaWidget === currentWidget &&
        previousOllamaConfig !== null &&
        previousOllamaConfig !== config
      ) {
        translation.invalidateActiveTranslation();
        widget.isDirty = true;
        const text = widget.rawValue ?? '';
        if (isTranslate && text.trim()) {
          const timing =
            appState.optionState.get('ComfyGrid.ollama.translate_timing') ?? 'on_generate';
          if (timing === 'on_generate') {
            translation.registerOrUnregisterPending(true);
          } else {
            translation.triggerTranslation(text);
          }
        }
      }
      previousOllamaConfig = config;
      previousOllamaWidget = currentWidget;
    });
  });

  onDestroy(() => {
    translationManager.unregister(widget.id);
  });

  async function moveToBoard(boardId: BoardId) {
    layout.setFloatingWidgets(widget.id, boardId);
    if (boardId === 'Tab') activateTabForNode(widget.node.id, boardId);
    await updateBoardFloatingState(widget.id);
  }

  $effect(() => {
    const currentWidget = widget;
    const currentTranslation = translation;
    currentWidget.textarea = textareaElement;
    currentWidget.triggerTranslation = (
      text = currentWidget.rawValue ?? currentWidget.value ?? '',
    ) => {
      currentWidget.isDirty = true;
      return currentTranslation.triggerTranslation(text);
    };
  });
</script>

{#snippet textarea()}
  {#if category === 'json'}
    <CodeEditor
      mode="json"
      enableTags={layout.isTagWidget(widget.id)}
      bind:value={widget.value}
      readonly={widget.readonly}
      placeholder={widget.placeholder}
      oninput={handleInput}
      onblur={handleBlur}
    />
  {:else if isTranslate}
    <CodeEditor
      rows={options.isFloating ? 1 : 6}
      readonly={widget.readonly}
      placeholder={widget.placeholder}
      bind:value={getRawInputValue, setRawInputValue}
      enableTags={false}
      oninput={handleInput}
      onblur={handleBlur}
    />
  {:else if category === 'prompt'}
    <CodeEditor
      mode="prompt"
      rows={options.isFloating ? 1 : 6}
      readonly={widget.readonly}
      placeholder={widget.placeholder}
      bind:value={widget.value}
      enableTags={layout.isTagWidget(widget.id)}
      oninput={handleInput}
      onblur={handleBlur}
    />
  {:else}
    <textarea
      class="flex-grow-1 form-control overflow-y-scroll rounded-top-0"
      oninput={handleInput}
      rows={options.isFloating ? 1 : 6}
      style:min-height={options.isFloating ? '0' : undefined}
      readonly={widget.readonly}
      placeholder={widget.placeholder}
      bind:value={widget.value}
      bind:this={textareaElement}></textarea>
  {/if}
{/snippet}

{#if !layout.floatingWidgets.get(widget.id) && !options.isTextareaOnly}
  <div
    class="d-flex flex-grow-1"
    title={widget.tooltip ?? ''}
    data-id={widget.id}
    data-name={widget.name}
  >
    <div class="vstack h-100 flex-grow-1 rounded textarea-container">
      <AppMenu context items={layoutMenuItems}>
        {#snippet trigger({ props })}
          <div
            {...props}
            class="d-flex border rounded-top border-bottom-0 bg-light d-flex py-0 ps-3 pe-0 align-items-center"
          >
            <TextareaCategory {widget} onManualTranslate={handleManualTranslate} />
            <div class="ms-auto">
              <GridStackMoveButton items={layoutMenuItems} />
            </div>
          </div>
        {/snippet}
      </AppMenu>
      <div class="d-flex flex-grow-1 overflow-y-hidden">
        {@render textarea()}
      </div>
    </div>
  </div>
{:else}
  {@render textarea()}
{/if}

<style lang="scss">
  textarea[readonly] {
    background-color: var(--bs-secondary-bg);
  }
  textarea:focus {
    border: var(--bs-border-width) solid var(--bs-border-color);
  }
  .textarea-container {
    transition:
      border-color 0.15s ease-in-out,
      box-shadow 0.15s ease-in-out;
    &:has(textarea:focus) {
      box-shadow: 0 0 0 var(--bs-focus-ring-width) var(--bs-focus-ring-color);
    }
  }
  :global(.node-widget:not(:has(.textarea-container))) {
    transition:
      border-color 0.15s ease-in-out,
      box-shadow 0.15s ease-in-out;
    &:has(textarea:focus) {
      border-color: var(--bs-border-color) !important;
      box-shadow: 0 0 0 var(--bs-focus-ring-width) var(--bs-focus-ring-color) !important;
    }
  }
</style>
