import { comfyGridApiClient } from '@/api/api-client';
import { saveLayoutObject } from '@/services/gridstack-service';
import { waitForOptionSave } from '@/services/options-service';
import { getTextCategory } from '@/services/text-widget-service';
import { notifyTranslationError } from '@/services/translation-error-service';
import { translationManager } from '@/services/translation-service.svelte';
import { appState } from '@/states/app-state.svelte';
import type { ComfyGridWidget } from '@/states/model-state.svelte';

// Grid mounts only the current group. Collect from the workflow at submission time.
export function registerWorkflowTranslations() {
    const { nodes, layout } = appState.workspaceState;
    if (!layout.translateWidgetIds.size) return;
    for (const node of nodes.values()) {
        for (const widget of node.widgets) {
            if (widget.type !== 'customtext' || !layout.isTranslateWidget(widget.id)) continue;
            getWidgetTranslation(widget).registerOrUnregisterPending(true);
        }
    }
}

export function translationModelOption() {
    return appState.optionState.get('ComfyGrid.translation.engine') === 'llama.cpp' ? 'ComfyGrid.llama.model' : 'ComfyGrid.ollama.model';
}

export function getTranslateSeedMode(widget: ComfyGridWidget): 'fixed' | 'random' {
    return (
        appState.workspaceState.layout.getTranslateSeedMode(widget.id) ??
        (appState.optionState.get('ComfyGrid.ollama.seed_mode') === 'random' ? 'random' : 'fixed')
    );
}

export function getTranslateThinking(widget: ComfyGridWidget): boolean {
    return appState.workspaceState.layout.getTranslateThinking(widget.id) ?? appState.optionState.get('ComfyGrid.ollama.think') === true;
}

function createWidgetTranslation(widget: ComfyGridWidget) {
    const layout = appState.workspaceState.layout;
    const isTranslate = () => getTextCategory(widget) === 'translate';
    const getRawInputValue = () => widget.rawValue ?? widget.value ?? '';

    let activeTranslationText = '';
    let activeTranslationPromise: Promise<void> | null = null;
    let activeTranslationRequestId = 0;
    let translationRequestId = 0;
    let deferredBlur = false;
    const translationControllers = new Set<AbortController>();

    async function triggerTranslation(text: string): Promise<void> {
        if (!isTranslate()) return;
        if (widget.node.isMutedOrBypassed) {
            deferredBlur = appState.optionState.get('ComfyGrid.ollama.translate_timing') === 'on_blur' && !!text.trim();
            return;
        }
        deferredBlur = false;
        if (activeTranslationRequestId === translationRequestId && activeTranslationText === text && activeTranslationPromise) {
            return activeTranslationPromise;
        }

        if (activeTranslationPromise) {
            const requestedVersion = translationRequestId;
            await activeTranslationPromise;
            if (requestedVersion !== translationRequestId || !isTranslate()) return;
            return triggerTranslation(text);
        }

        if (!widget.isDirty && !widget.translationFailed) {
            return;
        }

        activeTranslationText = text;
        const currentReqId = ++translationRequestId;
        activeTranslationRequestId = currentReqId;

        const execute = async () => {
            if (!text.trim()) {
                if (currentReqId === translationRequestId) {
                    widget.value = text;
                    widget.updateValue();
                    widget.isDirty = false;
                    widget.isTranslating = translationControllers.size > 0;
                    widget.translationFailed = false;
                    translationManager.unregister(widget.id);
                }
                return;
            }

            widget.translationPhase = 'waiting';
            widget.isTranslating = true;
            widget.translationFailed = false;
            const model = layout.getTranslateModel(widget.id) || appState.optionState.get(translationModelOption());
            const system = layout.getTranslateSystem(widget.id) || appState.optionState.get('ComfyGrid.ollama.system');

            if (!model) {
                console.warn('Ollama model not specified.');
                if (currentReqId === translationRequestId) {
                    widget.value = text;
                    notifyTranslationError({ code: 'missing_model' });
                    failTranslation();
                }
                return;
            }

            const controller = new AbortController();
            translationControllers.add(controller);
            try {
                const saving = waitForOptionSave();
                if (saving) await saving;
                if (controller.signal.aborted) return;
                const res = await comfyGridApiClient.translate(
                    model,
                    text,
                    system,
                    controller.signal,
                    getTranslateSeedMode(widget),
                    (phase) => {
                        if (currentReqId === translationRequestId) widget.translationPhase = phase;
                    },
                    getTranslateThinking(widget),
                );
                if (currentReqId !== translationRequestId || !isTranslate()) {
                    return;
                }

                const translated = res.json?.translated_text;
                const succeeded = res.ok && typeof translated === 'string' && translated.trim() !== '';
                if (succeeded) {
                    widget.value = translated;
                    widget.updateRawValue({ rawValue: text });
                    widget.isDirty = false;
                }
                widget.translationFailed = !succeeded;
                if (!succeeded) {
                    widget.isDirty = true;
                    notifyTranslationError(res.json?.detail ?? (res.ok ? { code: 'empty' } : undefined), res.status, model);
                }
            } catch (error) {
                if (currentReqId === translationRequestId && isTranslate()) {
                    widget.translationFailed = true;
                    widget.isDirty = true;
                    notifyTranslationError(error, undefined, model);
                }
            } finally {
                if (translationControllers.delete(controller)) {
                    widget.isTranslating = translationControllers.size > 0;
                }
                if (currentReqId === translationRequestId && isTranslate()) {
                    if (widget.translationFailed) failTranslation();
                    widget.updateValue();
                    saveLayoutObject(layout);
                    registerOrUnregisterPending();
                }
            }
        };

        const detach = translationManager.registerCancellation(widget.id, cancelTranslation, false);
        const promise = execute().finally(() => {
            detach();
            if (activeTranslationPromise === promise) {
                activeTranslationPromise = null;
                activeTranslationText = '';
            }
        });
        activeTranslationPromise = promise;
        translationManager.trackPromise(promise);

        return promise;
    }

    function registerOrUnregisterPending(retryFailed = false) {
        if (widget.node.isMutedOrBypassed) {
            translationManager.unregister(widget.id);
            return;
        }
        const timing = appState.optionState.get('ComfyGrid.ollama.translate_timing') ?? 'on_generate';
        // A never-mounted editor needs its source preserved before translation replaces widget.value.
        if (widget.rawValue == null && isTranslate() && timing !== 'manual') widget.initializeRawValue();
        const text = getRawInputValue();
        const translatedInput = widget.node.comfyNode.properties.rawValues?.[widget.index];
        if (isTranslate() && text.trim() !== '' && translatedInput !== text) {
            widget.isDirty = true;
        }
        if (retryFailed && isTranslate()) widget.translationFailed = false;
        if (isTranslate() && timing !== 'manual' && widget.isDirty && !widget.translationFailed && text.trim() !== '') {
            translationManager.register(widget.id, () => triggerTranslation(text));
        } else {
            translationManager.unregister(widget.id);
        }
    }

    function invalidateActiveTranslation() {
        deferredBlur = false;
        translationRequestId++;
        widget.isTranslating = translationControllers.size > 0;
        widget.translationFailed = false;
    }

    function cancelTranslation() {
        invalidateActiveTranslation();
        for (const controller of translationControllers) {
            controller.abort();
        }
        translationControllers.clear();
        activeTranslationPromise = null;
        activeTranslationText = '';
        activeTranslationRequestId = 0;
        widget.isTranslating = false;
        translationManager.unregister(widget.id);
    }

    function failTranslation() {
        translationManager.cancelAll();
        widget.translationFailed = true;
        widget.isDirty = true;
    }

    // Node modes can change while the widget's Grid tab is unmounted.
    widget.onTranslationModeChange = () => {
        if (!isTranslate()) return;
        const onBlur = appState.optionState.get('ComfyGrid.ollama.translate_timing') === 'on_blur';
        if (widget.node.isMutedOrBypassed) {
            const interrupted = onBlur && !!activeTranslationPromise && activeTranslationRequestId === translationRequestId;
            cancelTranslation();
            deferredBlur = interrupted;
            return;
        }
        const resume = deferredBlur && onBlur && appState.comfyUiState.available;
        deferredBlur = false;
        registerOrUnregisterPending();
        if (resume && widget.isDirty) void triggerTranslation(getRawInputValue());
    };

    return { triggerTranslation, registerOrUnregisterPending, invalidateActiveTranslation, cancelTranslation };
}

const widgetTranslations = new WeakMap<ComfyGridWidget, ReturnType<typeof createWidgetTranslation>>();

export function getWidgetTranslation(widget: ComfyGridWidget) {
    let translation = widgetTranslations.get(widget);
    if (!translation) {
        translation = createWidgetTranslation(widget);
        widgetTranslations.set(widget, translation);
    }
    return translation;
}
