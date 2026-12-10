import { get } from 'svelte/store';
import { comfyGridApiClient } from '@/api/api-client';
import { t } from '@/i18n/i18n';
import { refreshModels } from '@/services/models-service';
import { appState } from '@/states/app-state.svelte';
import type { GalleryNode } from '@/states/gallery-state.svelte';
import logger from '@/utils/logger';

/**
 * Handles user-initiated actions on gallery images:
 * save, download, upload to input, and send to image info.
 */
class GalleryManager {
    get canAccessMedia() {
        const state = appState.comfyUiState;
        return state.isBackendConnected && (state.mode === 'launch' || state.available);
    }

    mediaUrl(url: string): string {
        const state = appState.comfyUiState;
        if (state.available || state.mode !== 'launch') return url;
        const source = new URL(url, location.origin);
        if (source.origin !== location.origin || source.pathname !== '/api/view') return url;
        source.pathname = '/comfygrid/api/gallery_media';
        return source.href;
    }

    #currentNodeUrl() {
        const node = appState.galleryState.currentGalleryNode;
        if (!node?.assets) return { url: null, node: null };
        const url = node.assets.videoSingle ?? node.assets.originalSingle ?? node.assets.originalCompare?.[appState.galleryState.selectedCompareIndex ?? 0];
        return { url: url ? this.mediaUrl(url) : null, node };
    }

    #imageInfo(metadata: Record<string, string>, node: GalleryNode) {
        return {
            ...metadata,
            batchJobIndex: String(node.batchJobIndex),
            gallerySequence: String(appState.galleryState.showNodeStrip ? node.nodeIndex + 1 : 0),
        };
    }

    async saveImage(metadata: Record<string, string>) {
        const { url, node } = this.#currentNodeUrl();
        if (!node || !url) return;

        // Optimistically mark saved immediately for instant UI feedback
        const finishSave = appState.galleryState.beginSave(node.jobId, node.nodeId, node.batchJobIndex);
        let saved = false;

        try {
            const ret = await comfyGridApiClient.postSaveImage(url, this.#imageInfo(metadata, node));
            saved = ret.ok;
            if (!ret.ok) {
                logger.error('Failed to save image', ret.text);
                appState.toastState.addToast({ type: 'error', message: 'Failed to save image' });
            }
        } catch (e) {
            logger.error('Failed to save image', e);
            appState.toastState.addToast({ type: 'error', message: 'Failed to save image' });
        } finally {
            finishSave(saved);
        }
    }

    async downloadImage(metadata: Record<string, string>) {
        const { url, node } = this.#currentNodeUrl();
        if (!node || !url) return;

        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/comfygrid/api/download_image';
        form.style.display = 'none';
        form.target = '_blank';

        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = 'form';
        input.value = JSON.stringify({ url, image_info: this.#imageInfo(metadata, node) });
        form.appendChild(input);

        document.body.appendChild(form);
        form.submit();
        form.remove();

        appState.galleryState.markDownloaded(node.jobId, node.nodeId, node.batchJobIndex);
    }

    async uploadToInput() {
        const { url } = this.#currentNodeUrl();
        if (!url) return;

        try {
            const params = new URL(url).searchParams;
            const originalFilename = params.get('filename') ?? 'image.png';
            const ext = originalFilename.substring(originalFilename.lastIndexOf('.')) || '.png';
            const filename = `gallery_${Date.now()}${ext}`;

            const res = await comfyGridApiClient.postUploadToInput(url, filename);
            if (res.ok && res.json.message === 'uploaded') {
                await refreshModels('images');

                for (const node of appState.workspaceState.nodes.values()) {
                    for (const widget of node.widgets) {
                        if (widget.className === 'ComboWidget') {
                            widget.updateSelect({ addOptions: [filename] });
                        }
                    }
                }
                appState.toastState.addToast({
                    type: 'success',
                    message: get(t)('toast.send_to_input_success'),
                });
            } else {
                appState.toastState.addToast({
                    type: 'error',
                    message: get(t)('toast.send_to_input_failed'),
                });
            }
        } catch (e) {
            logger.error('Failed to upload to input', e);
            appState.toastState.addToast({
                type: 'error',
                message: get(t)('toast.send_to_input_failed'),
            });
        }
    }

    async sendToImageInfo() {
        const { url } = this.#currentNodeUrl();
        if (!url) return;

        try {
            const params = new URL(url).searchParams;
            const filename = params.get('filename') ?? 'image.png';

            const metadata = appState.galleryState.currentGalleryJob?.metadata;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const blob = await res.blob();
            const file = new File([blob], filename, { type: blob.type });

            appState.uiState.fileToOpenInImageInfo = file;
            appState.uiState.metadataToOpenInImageInfo = metadata ?? null;
            appState.uiState.activePageId = 'image-info';
        } catch (e) {
            logger.error('Failed to send image to info', e);
        }
    }
}

export const galleryManager = new GalleryManager();
