import type { Model } from '@/states/storage-state.svelte';
import type { Job } from '@/types/job';
import type { ExtensionManifest } from '@/types/manifest';
import type { ImageInfo, TranslationProgress } from '@/types/model-shared';
import type { SetupConfig, WorkspaceInfo } from '@/types/setup';
import type { Version } from '@/types/verion';
import type { WorkflowListResponse } from '@/types/workflow';
import logger from '@/utils/logger';

const TRANSLATION_TIMEOUT_MS = 125_000;

type ApiResult = {
    ok: boolean;
    status: number;
};

type ApiResultJson<T = unknown> = ApiResult & {
    json: T;
};

type TranslationResult = { ok?: boolean; translated_text?: string; detail?: unknown };

async function fetchTranslationStream(options: RequestInit, onProgress: (phase: TranslationProgress) => void): Promise<ApiResultJson<TranslationResult>> {
    const response = await fetch('/comfygrid/api/llm/translate/stream', options);
    if (!response.ok) {
        return { ok: false, status: response.status, json: await response.json().catch(() => ({})) };
    }
    if (!response.body) throw new Error('Missing translation stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffered += decoder.decode(value, { stream: true });
            const lines = buffered.split('\n');
            buffered = lines.pop() ?? '';
            for (const line of lines) {
                if (!line.startsWith('data: ')) continue;
                const event = JSON.parse(line.slice(6)) as TranslationResult & { type: string; status: number };
                if (event.type === 'loading' || event.type === 'processing' || event.type === 'thinking' || event.type === 'generating') onProgress(event.type);
                if (event.type === 'result') {
                    const { status, translated_text, detail } = event;
                    return { ok: status === 200, status, json: { translated_text, detail } };
                }
            }
        }
        return { ok: false, status: 502, json: { detail: { code: 'incomplete' } } };
    } finally {
        reader.releaseLock();
    }
}

type ApiResultText = ApiResult & {
    text: string;
};

type ApiResultBlob = ApiResult & {
    blob: Blob;
};

async function fetchApiJson<T = unknown>(url: string, options: RequestInit = {}, readErrorBody = false): Promise<ApiResultJson<T>> {
    try {
        const res = await fetch(url, options);
        if (res.ok) {
            const json = await res.json().catch(() => ({}) as T);
            return { ok: true, status: res.status, json };
        }
        const json = readErrorBody ? await res.json().catch(() => ({}) as T) : ({} as T);
        return { ok: false, status: res.status, json };
    } catch (e) {
        if (options.signal?.aborted) throw e;
        logger.error(url, e);
        if (readErrorBody) throw e;
        return { ok: false, status: 500, json: {} as T };
    }
}

async function fetchApiText(url: string, options: RequestInit = {}): Promise<ApiResultText> {
    try {
        const res = await fetch(url, options);
        if (res.ok) {
            return { ok: true, status: res.status, text: await res.text() };
        }
        return { ok: false, status: res.status, text: '' };
    } catch (e) {
        logger.error(url, e);
        return { ok: false, status: 500, text: '' };
    }
}

async function fetchApiBlob(url: string, options: RequestInit = {}): Promise<ApiResultBlob> {
    try {
        const res = await fetch(url, options);
        if (res.ok) {
            return { ok: true, status: res.status, blob: await res.blob() };
        }
        return { ok: false, status: res.status, blob: new Blob() };
    } catch (e) {
        logger.error(url, e);
        return { ok: false, status: 500, blob: new Blob() };
    }
}

class ComfyGridApiClient {
    async postRestart<T = unknown>(): Promise<ApiResultJson<T>> {
        return await fetchApiJson('/comfygrid/api/restart', { method: 'POST' });
    }

    async getSetupStatus(): Promise<ApiResultJson<{ mode: 'launch' | 'connect' | null; launched: boolean }>> {
        return await fetchApiJson('/comfygrid/api/setup/status');
    }

    async postSetupStop(): Promise<ApiResultJson<{ message: string }>> {
        return await fetchApiJson('/comfygrid/api/setup/stop', { method: 'POST' });
    }

    async getVersionInfo(): Promise<ApiResultJson<Version>> {
        return await fetchApiJson('/comfygrid/api/version_info');
    }

    async postImageInfo(file: File): Promise<ApiResultJson<{ metadata?: string; prompt?: string; workflow?: string; comfygrid?: string } | null>> {
        const formData = new FormData();
        formData.append('file', file);
        return await fetchApiJson('/comfygrid/api/image_info', {
            method: 'POST',
            body: formData,
        });
    }

    async fetchWorkflowUrl(url: string): Promise<ApiResult & { file?: File }> {
        try {
            const response = await fetch('/comfygrid/api/workflow/import-url', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
                signal: AbortSignal.timeout(40_000),
            });
            if (!response.ok) return { ok: false, status: response.status };
            const filename = decodeURIComponent(response.headers.get('X-ComfyGrid-Filename') ?? 'workflow.json');
            const blob = await response.blob();
            return { ok: true, status: response.status, file: new File([blob], filename, { type: blob.type }) };
        } catch (error) {
            logger.error('Failed to fetch remote workflow:', error);
            return { ok: false, status: 0 };
        }
    }

    private encodePath(path: string): string {
        return path.split('/').map(encodeURIComponent).join('/');
    }

    async getModelInfo(modelInfo: string): Promise<
        ApiResultJson<{
            description?: string;
            descriptionFormat?: 'html' | 'md' | 'txt';
            url?: string;
            rate?: number;
            favorite?: boolean;
            nsfw?: boolean;
            trainedWords: string[];
        }>
    > {
        return await fetchApiJson(`/comfygrid/api/model_info=${this.encodePath(modelInfo)}`);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async postFetchInfo(url: string): Promise<ApiResultJson<any>> {
        return await fetchApiJson(
            '/comfygrid/api/fetch_info',
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ url }),
            },
            true,
        );
    }

    async postModelInfo(modelInfo: string, data: unknown): Promise<ApiResultJson<{ message: string }>> {
        return await fetchApiJson(`/comfygrid/api/model_info=${this.encodePath(modelInfo)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
        });
    }

    async deleteImage<T = unknown>(payload: ImageInfo): Promise<ApiResultJson<T>> {
        const query = new URLSearchParams({
            type: payload.type,
            filename: payload.filename,
            subfolder: payload.subfolder,
        });
        return await fetchApiJson(`/comfygrid/api/delete_image?${query}`, {
            method: 'DELETE',
        });
    }

    async getSetupConfig(signal?: AbortSignal): Promise<ApiResultJson<SetupConfig>> {
        return await fetchApiJson('/comfygrid/api/setup/config', { signal });
    }

    async saveSetupProfile(profile: WorkspaceInfo, id?: string): Promise<ApiResultJson<WorkspaceInfo & { error?: string; detail?: unknown }>> {
        return await fetchApiJson(
            `/comfygrid/api/setup/profiles${id ? `/${encodeURIComponent(id)}` : ''}`,
            {
                method: id ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(profile),
            },
            true,
        );
    }

    async deleteSetupProfile(id: string): Promise<ApiResultJson<{ error?: string }>> {
        return await fetchApiJson(`/comfygrid/api/setup/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }, true);
    }

    async postSetupLaunch(body: string): Promise<ApiResultJson<{ error: string }>> {
        return await fetchApiJson(
            '/comfygrid/api/setup/launch',
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body,
            },
            true,
        );
    }

    async getUpdateCheck(): Promise<
        ApiResultJson<{
            current_version: string;
            latest_version: string;
            has_update: boolean;
            download_url: string | null;
            release_notes: string;
        }>
    > {
        return await fetchApiJson('/comfygrid/api/update/check');
    }

    async postDialogFile(title: string, filetypes: string[][], initialDir?: string, directory = false): Promise<ApiResultJson<{ path: string }>> {
        return await fetchApiJson(directory ? '/comfygrid/api/dialog/directory' : '/comfygrid/api/dialog/file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, filetypes, initial_dir: initialDir || '' }),
        });
    }

    async getJobs(jobId: string): Promise<
        ApiResultJson<{
            jobId: string;
            nodeIds: string[];
            prompt: string;
            workflow: string;
            ckpt_name: string;
        }>
    > {
        return await fetchApiJson(`/comfygrid/api/jobs/${jobId}`);
    }

    async postJobs(jobId: string, nodeIds: string[], prompt: string, workflow: string, ckpt_name: string) {
        return await fetchApiJson(`/comfygrid/api/jobs/${jobId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jobId, nodeIds, prompt, workflow, ckpt_name, viewed: false }),
        });
    }

    async getAllJobs(): Promise<
        ApiResultJson<Record<string, { jobId: string; nodeIds: string[]; prompt: string; workflow: string; ckpt_name: string; viewed?: boolean }>>
    > {
        return await fetchApiJson('/comfygrid/api/jobs');
    }

    async patchJobViewed(jobId: string): Promise<ApiResultJson> {
        return await fetchApiJson(`/comfygrid/api/jobs/${jobId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ viewed: true }),
        });
    }

    async getCustomNodes(): Promise<ApiResultJson<ExtensionManifest[]>> {
        return await fetchApiJson('/comfygrid/api/extensions');
    }

    async getWorkflows(): Promise<ApiResultJson<WorkflowListResponse>> {
        return await fetchApiJson<WorkflowListResponse>('/comfygrid/api/workflows');
    }

    async createWorkflowFolder(folderPath: string): Promise<ApiResultJson<{ status: string }>> {
        return await fetchApiJson('/comfygrid/api/workflows/folder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder_path: folderPath }),
        });
    }

    async renameWorkflow(oldPath: string, newName: string): Promise<ApiResultJson<{ status: string; new_path: string }>> {
        return await fetchApiJson('/comfygrid/api/workflows/rename', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ old_path: oldPath, new_name: newName }),
        });
    }

    async moveWorkflow(sourcePath: string, targetDirPath: string): Promise<ApiResultJson<{ status: string; new_path: string }>> {
        return await fetchApiJson('/comfygrid/api/workflows/move', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source_path: sourcePath, target_dir_path: targetDirPath }),
        });
    }

    async deleteWorkflow(path: string): Promise<ApiResultJson<{ status: string }>> {
        return await fetchApiJson('/comfygrid/api/workflows', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path }),
        });
    }

    async toggleWorkflowFavorite(path: string, isFavorite?: boolean): Promise<ApiResultJson<{ status: string; is_favorite: boolean }>> {
        return await fetchApiJson('/comfygrid/api/workflows/favorite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, is_favorite: isFavorite }),
        });
    }

    async getWorkflowContent(path: string): Promise<ApiResultJson<unknown>> {
        return await fetchApiJson(`/comfygrid/api/workflows/content?path=${encodeURIComponent(path)}`);
    }

    async saveWorkflowThumbnail(path: string, imageBase64: string): Promise<ApiResultJson<{ status: string }>> {
        return await fetchApiJson('/comfygrid/api/workflows/thumbnail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path, image_base64: imageBase64 }),
        });
    }

    async postUploadToInput(url: string, filename: string): Promise<ApiResultJson<{ message: string }>> {
        return await fetchApiJson('/comfygrid/api/upload_to_input', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, filename }),
        });
    }

    async getVideoThumbnail(url: string, size: number = 120): Promise<ApiResultBlob> {
        return await fetchApiBlob(`/comfygrid/api/video_thumbnail?url=${encodeURIComponent(url)}&size=${size}`);
    }

    async postSaveImage(url: string, imageInfo: unknown): Promise<ApiResultText> {
        return await fetchApiText('/comfygrid/api/save_image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, image_info: imageInfo }),
        });
    }

    async postPaintData(image: Blob, signal?: AbortSignal): Promise<ApiResultJson<{ image: string; mask: string; error?: string }>> {
        const formData = new FormData();
        formData.append('file', image, 'paint-image');
        return await fetchApiJson('/comfygrid/api/paint_data', { method: 'POST', body: formData, signal }, true);
    }

    async postApplyMask(payload: {
        file: { blob: Blob; filename: string };
        mask: { blob: Blob; filename: string };
        filename: string;
        subfolder: string;
    }): Promise<ApiResultJson<{ message: string; error?: string }>> {
        // Create FormData
        const { file, mask, filename, subfolder } = payload;
        const formData = new FormData();
        formData.append('file', file.blob, file.filename);
        formData.append('mask', mask.blob, mask.filename);
        formData.append('filename', filename);
        formData.append('subfolder', subfolder);

        return await fetchApiJson(
            '/comfygrid/api/apply_mask',
            {
                method: 'POST',
                body: formData,
            },
            true,
        );
    }

    async getExtensionResources(): Promise<ApiResultJson<Array<string>>> {
        return await fetchApiJson('/comfygrid/api/extension/resources');
    }

    async getList(dirName: string, extensions: string[], refresh: boolean = false): Promise<ApiResultJson<Model[]>> {
        const params = new URLSearchParams({
            dir_name: dirName,
            ext: extensions.join(','),
        });
        if (refresh) {
            params.append('refresh', 'true');
        }
        return await fetchApiJson(`/comfygrid/api/list?${params.toString()}`);
    }

    async getOpts(): Promise<
        ApiResultJson<{
            opts: Record<string, string>;
            forms: Record<string, string>;
            ext_forms: Record<string, string>;
        }>
    > {
        return await fetchApiJson('/comfygrid/api/opts');
    }

    async postOpts(opts: ReadonlyMap<string, string>): Promise<ApiResultJson> {
        return await fetchApiJson('/comfygrid/api/opts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.fromEntries(opts)),
        });
    }

    async getPages(): Promise<ApiResultJson<Array<{ id: string; title: string }>>> {
        return await fetchApiJson('/comfygrid/api/pages');
    }

    async getLlmStatus(engine?: 'ollama' | 'llama.cpp'): Promise<ApiResultJson<{ available: boolean; models: string[]; model_sizes?: Record<string, number | null>; detail?: string }>> {
        const query = engine ? `?engine=${engine}` : '';
        return await fetchApiJson(`/comfygrid/api/llm/status${query}`, {}, true);
    }

    async unloadTranslationModel(signal: AbortSignal) {
        return fetchApiJson<{ detail?: string }>('/comfygrid/api/llm/llama/unload', { method: 'POST', signal }, true);
    }

    async translate(
        model: string,
        text: string,
        system?: string,
        signal?: AbortSignal,
        seedMode?: 'fixed' | 'random',
        onProgress?: (phase: TranslationProgress) => void,
        think?: boolean,
    ): Promise<ApiResultJson<TranslationResult>> {
        const controller = new AbortController();
        const cancel = () => controller.abort(signal?.reason);
        if (signal?.aborted) cancel();
        else signal?.addEventListener('abort', cancel, { once: true });
        const timeout = setTimeout(() => controller.abort(new DOMException('Translation request timed out.', 'TimeoutError')), TRANSLATION_TIMEOUT_MS);
        let rejectOnAbort: (() => void) | undefined;
        try {
            if (controller.signal.aborted) throw controller.signal.reason;
            const cancelled = new Promise<never>((_, reject) => {
                rejectOnAbort = () => reject(controller.signal.reason);
                controller.signal.addEventListener('abort', rejectOnAbort, { once: true });
            });
            const options: RequestInit = {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model, text, system, seed_mode: seedMode, think }),
                signal: controller.signal,
            };
            const request = onProgress
                ? fetchTranslationStream(options, onProgress)
                : fetchApiJson<TranslationResult>('/comfygrid/api/llm/translate', options, true);
            return await Promise.race([request, cancelled]);
        } finally {
            clearTimeout(timeout);
            signal?.removeEventListener('abort', cancel);
            if (rejectOnAbort) controller.signal.removeEventListener('abort', rejectOnAbort);
        }
    }
}

class ComfyUiApiClient {
    async history(): Promise<ApiResultJson<Record<string, { outputs: Record<string, { images: ImageInfo[] }> }>>> {
        return await fetchApiJson('/api/history');
    }

    async queue(): Promise<ApiResultJson<{ queue_running: Array<Array<string>>; queue_pending: Array<Array<string>> }>> {
        return await fetchApiJson('/api/queue');
    }

    async jobs(params?: Record<string, string>): Promise<ApiResultJson<{ jobs: Job[] }>> {
        let query = '';
        if (params) {
            query = new URLSearchParams(params).toString();
        }
        return await fetchApiJson(`/api/jobs?${query}`);
    }

    async deleteQueues(jobIds: string[]): Promise<ApiResultJson> {
        return await fetchApiJson('/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delete: jobIds }),
        });
    }

    async clearQueues(): Promise<ApiResultJson> {
        return await fetchApiJson('/queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clear: true }),
        });
    }

    async interrupt(): Promise<ApiResultJson> {
        return await fetchApiJson('/interrupt', { method: 'POST' });
    }

    async free(payload: { unload_models: boolean }): Promise<ApiResultJson> {
        return await fetchApiJson('/free', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, free_memory: true }),
        });
    }

    async uploadImage(file: File, overwrite: boolean = true): Promise<ApiResultJson<{ name: string; subfolder: string; type: string }>> {
        const formData = new FormData();
        formData.append('image', file);
        formData.append('overwrite', overwrite ? 'true' : 'false');
        formData.append('type', 'input');
        return await fetchApiJson<{ name: string; subfolder: string; type: string }>('/upload/image', {
            method: 'POST',
            body: formData,
        });
    }
}

export const comfyGridApiClient = new ComfyGridApiClient();
export const comfyUiApiClient = new ComfyUiApiClient();
