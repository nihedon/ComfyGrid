import { debounce } from 'es-toolkit';
import { comfyGridApiClient } from '@/api/api-client';
import { appState } from '@/states/app-state.svelte';
import logger from '@/utils/logger';
import { callOptionsChangedCallbacks } from './callback-service';

let savePromise = Promise.resolve();
let currentSave: Promise<void> | undefined;
let pendingSaves: { resolve: () => void; reject: (error: unknown) => void }[] = [];

export async function loadOpts() {
    try {
        const res = await comfyGridApiClient.getOpts();
        if (res.ok) {
            const data = res.json;
            globalThis.opts = { ...globalThis.opts, ...data.opts };
            const legacyGrid = globalThis.opts['ComfyGrid.ui.show_gridstack_grid'];
            if (globalThis.opts['ComfyGrid.ui.gridstack_background'] === undefined && typeof legacyGrid === 'boolean') {
                globalThis.opts['ComfyGrid.ui.gridstack_background'] = legacyGrid ? 'grid' : 'none';
            }
            delete globalThis.opts['ComfyGrid.ui.show_gridstack_grid'];
            globalThis.forms = { ...globalThis.forms, ...data.forms };
            delete globalThis.forms['ComfyGrid.ui.show_gridstack_grid'];
            delete globalThis.opts['ComfyGrid.ollama.use_codemirror'];
            delete globalThis.forms['ComfyGrid.ollama.use_codemirror'];
            globalThis.extForms = { ...globalThis.extForms, ...data.ext_forms };

            appState.optionState.opts = globalThis.opts;
            appState.optionState.forms = globalThis.forms;
            appState.optionState.extForms = globalThis.extForms;
        }
    } catch (error) {
        logger.error('Failed to fetch opts:', error);
    }
}

function saveOpts(): void {
    const waiting = pendingSaves;
    pendingSaves = [];
    const opts = new Map(appState.optionState.opts);

    // Serialize batches so an older request cannot overwrite newer settings.
    const batch = savePromise.then(async () => {
        try {
            const res = await comfyGridApiClient.postOpts(opts);
            if (!res.ok) throw new Error(`Failed to save opts: ${res.status}`);
            callOptionsChangedCallbacks();
            waiting.forEach(({ resolve }) => resolve());
        } catch (error) {
            waiting.forEach(({ reject }) => reject(error));
            throw error;
        }
    });
    currentSave = batch;
    savePromise = batch.catch(() => {}).finally(() => {
        if (currentSave === batch) currentSave = undefined;
    });
}

const saveOptsDebounced = debounce(saveOpts, 1000);

export function waitForOptionSave(): Promise<void> | undefined {
    if (pendingSaves.length) saveOptsDebounced.flush();
    return currentSave;
}

export function saveOptsWithCallback(callback?: () => void): Promise<void> {
    const promise = new Promise<void>((resolve, reject) => {
        pendingSaves.push({ resolve, reject });
    }).then(() => callback?.());
    // Existing UI callers may intentionally save without awaiting the result.
    void promise.catch((error) => logger.error('Failed to save opts:', error));
    saveOptsDebounced();
    return promise;
}
