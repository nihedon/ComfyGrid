import { get } from 'svelte/store';
import { comfyGridApiClient } from '@/api/api-client';
import { t } from '@/i18n/i18n';
import type { Model, ModelTypes } from '@/states/storage-state.svelte';
import logger from '@/utils/logger';
import { toastState } from './toast-state.svelte';

class ModalState {
    #selectedModelPath: string = $state();
    #modelDir: ModelTypes = $state();
    #modelSubdirs: string[] = $state();
    #valueSet: ReadonlySet<string> | null | (() => ReadonlySet<string> | null) = $state();
    #handleSelect: (model: Model) => void;

    setup(
        selectedModelPath: string,
        modelDir: ModelTypes,
        modelSubdirs: string[],
        valueSet: ReadonlySet<string> | null | (() => ReadonlySet<string> | null),
        onSelect: (model: Model) => void,
    ) {
        this.#selectedModelPath = selectedModelPath;
        this.#modelDir = modelDir;
        this.#modelSubdirs = modelSubdirs;
        this.#valueSet = valueSet;
        this.#handleSelect = onSelect;
    }

    get selectedModelPath() {
        return this.#selectedModelPath;
    }
    get modelDir() {
        return this.#modelDir;
    }
    get modelSubdirs(): ReadonlyArray<string> {
        return this.#modelSubdirs;
    }
    get valueSet(): ReadonlySet<string> {
        return typeof this.#valueSet === 'function' ? this.#valueSet() : this.#valueSet;
    }
    get handleSelect() {
        return this.#handleSelect;
    }

    clearModelDir() {
        this.#modelDir = null;
        this.#valueSet = null;
        this.clearCallback();
    }

    clearCallback() {
        this.#handleSelect = null;
    }
}

class InpaintModalState {
    #baseImage: {
        filename: string;
        subfolder: string;
    } = $state();
    #imageUrl: string = $state(null);

    #handleUpload: (filename: string) => void;

    setup(
        baseImage: {
            filename: string;
            subfolder: string;
            type?: string;
        },
        imageUrl: string | null,
        handleUpload: (filename: string) => void,
    ) {
        this.#baseImage = baseImage;
        this.#imageUrl = imageUrl;
        this.#handleUpload = handleUpload;
    }

    get baseImage() {
        return this.#baseImage;
    }
    get imageUrl() {
        return this.#imageUrl;
    }
    get handleUpload() {
        return this.#handleUpload;
    }

    async savePaint(maskDataUrl: string, imageDataUrl: string) {
        const baseImage = { ...this.#baseImage };
        const handleUpload = this.#handleUpload;
        try {
            // Get image blob from data URL (this is the potentially resized image)
            const [maskBlob, imageBlob] = await Promise.all([
                (async () => {
                    // Get mask blob from data URL
                    const maskRes = await fetch(maskDataUrl);
                    return maskRes.blob();
                })(),
                (async () => {
                    // Get image blob from data URL (this is the potentially resized image)
                    const imageRes = await fetch(imageDataUrl);
                    return imageRes.blob();
                })(),
            ]);

            // Prepare filename
            let filename = baseImage.filename;
            const lastDotIndex = filename.lastIndexOf('.');
            if (lastDotIndex !== -1) {
                filename = filename.substring(0, lastDotIndex);
            }
            if (!filename.endsWith('_mask')) {
                filename += '_mask';
            }
            filename += '.png';

            // Upload to apply mask endpoint
            const res = await comfyGridApiClient.postApplyMask({
                file: { blob: imageBlob, filename: 'original.png' },
                mask: { blob: maskBlob, filename: 'mask.png' },
                filename,
                subfolder: baseImage.subfolder,
            });

            if (!res.ok || res.json?.message !== 'uploaded') {
                throw new Error(res.json?.error || (res.ok ? 'Unexpected image save response' : `HTTP ${res.status}`));
            }
            handleUpload?.(filename);
            return true;
        } catch (e) {
            logger.error('Failed to apply mask', e);
            const reason = e instanceof Error ? e.message : String(e);
            toastState.addToast({
                type: 'error',
                message: get(t)('toast.paint_save_failed', { reason }, `Failed to save the edited image: ${reason}`),
            });
            return false;
        }
    }

    closePaintModal() {
        this.#imageUrl = '';
        this.#handleUpload = null;
    }
}

class DescriptionModalState {
    #model = $state<Model | null>(null);
    #models = $state.raw<readonly Model[]>([]);
    #onSelect = $state<((model: Model) => void) | undefined>();
    #subdirs = $state<ReadonlyArray<string>>([]);
    #sessionId = $state(0);

    get sessionId() {
        return this.#sessionId;
    }

    get model() {
        return this.#model;
    }
    get subdirs() {
        return this.#subdirs;
    }

    get models() {
        return this.#models;
    }

    get onSelect() {
        return this.#onSelect;
    }

    show(model: Model, subdirs: ReadonlyArray<string>, models: readonly Model[] = [], onSelect?: (model: Model) => void) {
        this.#sessionId++;
        this.#model = model;
        this.#models = models;
        this.#onSelect = onSelect;
        this.#subdirs = subdirs;
    }

    close() {
        this.#sessionId++;
        this.#model = null;
        this.#models = [];
        this.#onSelect = undefined;
    }
}

class OllamaSettingModalState {
    #isOpen = $state(false);
    #widgetId = $state<string | null>(null);

    get isOpen() {
        return this.#isOpen;
    }

    get widgetId() {
        return this.#widgetId;
    }

    show(widgetId: string) {
        this.#widgetId = widgetId;
        this.#isOpen = true;
    }

    close() {
        this.#isOpen = false;
        this.#widgetId = null;
    }
}

export const modalState = new ModalState();
export const inpaintModalState = new InpaintModalState();
export const descriptionModalState = new DescriptionModalState();
export const ollamaSettingModalState = new OllamaSettingModalState();
