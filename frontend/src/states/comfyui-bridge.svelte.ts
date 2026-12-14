import { ComfyUiApiHook } from '@/bridge/comfyui-api-hook';
import { NodeDuplicationError, duplicateNodeAfter } from '@/bridge/node-duplication';
import { nodeQueueManager } from '@/bridge/node-queue-manager';
import { executionManager } from '@/managers/execution-manager';
import { registerWorkflowTranslations } from '@/services/widget-translation-service';
import { comfyGridApiClient } from '@/api/api-client';
import { t } from '@/i18n/i18n';
import { get } from 'svelte/store';
import { translationManager } from '@/services/translation-service.svelte';
import type { ComfyGraph, ComfyNode } from '@/types/comfy-model';
import type { OpenWorkflowInfo, OpenWorkflowSnapshot, WorkflowCapture, WorkflowSaveResult } from '@/types/comfy-workflow';
import logger from '@/utils/logger';
import { appState } from './app-state.svelte';

/**
 *
 * @param graph
 */
async function waitOnDrawBackgroundAll(graph: ComfyGraph) {
    for (const node of graph.nodes) {
        try {
            node.onDrawBackground?.();
        } catch (error) {
            logger.error('Error in onDrawBackground for node', node, error);
        }
    }
    await new Promise((resolve) => requestAnimationFrame(resolve));
}

export class ComfyUiBridge {
    static #instance: ComfyUiBridge;

    readonly #app = $derived(appState.comfyUiState.app);

    static getInstance() {
        if (!this.#instance) {
            this.#instance = new this();
        }
        return this.#instance;
    }

    private constructor() {}

    getOpenWorkflows(): OpenWorkflowInfo[] {
        return appState.comfyUiState.app?.comfyGridWorkflows?.listWorkflows() ?? [];
    }

    async selectWorkflow(path: string): Promise<void> {
        const api = appState.comfyUiState.app?.comfyGridWorkflows;
        if (!api?.selectWorkflow) throw new Error('ComfyGrid workflow extension is unavailable. Restart ComfyUI to update it.');
        await api.selectWorkflow(path);
    }

    closeWorkflow(path: string, onActiveWorkflowChanged?: () => void): OpenWorkflowInfo {
        const workflows = this.getOpenWorkflows();
        const index = workflows.findIndex((workflow) => workflow.path === path);
        const doc = appState.comfyUiState.window?.document;
        const tabs = Array.from(doc?.querySelectorAll('[data-testid="workflow-tab"], .workflow-tab') ?? []);
        if (
            index === -1 ||
            tabs.length !== workflows.length ||
            tabs.some((tab, i) => tab.querySelector('.workflow-label')?.textContent?.trim() !== workflows[i].name.trim())
        ) {
            throw new Error('Could not identify the ComfyUI workflow tab to close.');
        }

        // Use the native close flow so ComfyUI handles unsaved edits and replacement tabs.
        const button = tabs[index].querySelector<HTMLButtonElement>('button[data-testid="close-workflow-button"], button.close-button');
        if (!button || button.disabled) throw new Error('ComfyUI workflow close button is unavailable.');
        if (workflows[index].selected && onActiveWorkflowChanged) {
            this.#watchActiveWorkflowClose(path, tabs[index], onActiveWorkflowChanged);
        }
        button.click();
        return workflows[index];
    }

    #activeCloseObserver?: MutationObserver;

    #watchActiveWorkflowClose(path: string, tab: Element, onChanged: () => void) {
        this.#activeCloseObserver?.disconnect();
        const frame = appState.comfyUiState.window;
        const app = this.#app;
        if (!frame) return;
        const observer = new MutationObserver(() => {
            if (frame !== appState.comfyUiState.window || app !== this.#app) {
                observer.disconnect();
                return;
            }
            if (tab.isConnected) return;
            const workflows = this.getOpenWorkflows();
            if (workflows.some((workflow) => workflow.path === path)) return;
            observer.disconnect();
            if (workflows.some((workflow) => workflow.selected)) onChanged();
        });
        this.#activeCloseObserver = observer;
        observer.observe(frame.document.documentElement, { childList: true, subtree: true });
    }

    async saveWorkflow(promptName: (defaultName: string) => string | null): Promise<WorkflowSaveResult | null> {
        const api = appState.comfyUiState.app?.comfyGridWorkflows;
        if (!api?.saveWorkflow) throw new Error('ComfyGrid workflow extension is unavailable. Restart ComfyUI to update it.');
        return api.saveWorkflow(promptName);
    }

    async getOpenWorkflowSnapshots(paths?: string[]): Promise<OpenWorkflowSnapshot[]> {
        const api = appState.comfyUiState.app?.comfyGridWorkflows;
        if (!api) throw new Error('ComfyGrid workflow extension is unavailable. Restart ComfyUI to update it.');
        return api.getWorkflows(paths);
    }

    getWorkflowCapture(path: string): WorkflowCapture | null {
        return appState.comfyUiState.app?.comfyGridWorkflows?.getWorkflowCapture(path) ?? null;
    }

    captureWorkflow(path?: string): WorkflowCapture | null {
        return appState.comfyUiState.app?.comfyGridWorkflows?.captureWorkflow(path) ?? null;
    }

    duplicateNode(payload: { nodeId: string }): ComfyNode {
        const source = appState.workspaceState.getRealNode(payload.nodeId)?.comfyNode;
        if (!source) throw new NodeDuplicationError('unavailable');
        return duplicateNodeAfter(source);
    }

    toggleNodeCollapsed(payload: { nodeId: string }): void {
        const node = appState.workspaceState.getRealNode(payload.nodeId);
        const source = node?.comfyNode;
        const graph = source?.graph;
        if (!node || !source || !graph || graph.getNodeById(source.id) !== source) throw new Error('Node is no longer available');
        graph.beforeChange(source);
        try {
            source.collapse(false);
            node.collapsed = Boolean(source.flags.collapsed ?? source.collapsed);
        } finally {
            graph.afterChange(source);
            graph.setDirtyCanvas(true, true);
        }
    }

    deleteNode(payload: { nodeId: string }): void {
        const source = appState.workspaceState.getRealNode(payload.nodeId)?.comfyNode;
        const graph = source?.graph;
        if (!source || !graph || graph.getNodeById(source.id) !== source) throw new Error('Node is no longer available');
        if (source.block_delete || source.ignore_remove) throw new Error('Node cannot be deleted');
        graph.beforeChange(source);
        try {
            // Match ComfyUI's canvas deletion; let the native method decide how to reconnect.
            source.connectInputToOutput?.();
            graph.remove(source);
            if (graph.getNodeById(source.id) === source) throw new Error('Node cannot be deleted');
        } finally {
            graph.afterChange(source);
            graph.setDirtyCanvas(true, true);
        }
    }

    async getWorkflow(): Promise<{
        graphId: string;
        name: string;
        nodes: ComfyNode[];
        workflowPath?: string;
    }> {
        const app = appState.comfyUiState.app;
        const nodes: ComfyNode[] = app.rootGraph.nodes;

        await waitOnDrawBackgroundAll(app.rootGraph);

        ComfyUiApiHook.hookForGraphSetDirtyCanvas(app.rootGraph);
        for (const topNode of app.rootGraph.nodes) {
            ComfyUiApiHook.hookForWidgetCallback(topNode);
        }

        const activeWorkflow = this.getOpenWorkflows().find((workflow) => workflow.selected);
        const title = activeWorkflow?.name || 'Untitled';

        return {
            graphId: app.rootGraph.id,
            name: title,
            nodes,
            workflowPath: activeWorkflow?.path,
        };
    }

    async #prepareGeneration(signal: AbortSignal): Promise<boolean> {
        do {
            if (!(await translationManager.waitForAllTranslations(signal)) || signal.aborted) return false;
            const options = appState.optionState;
            if (options.get('ComfyGrid.translation.engine') !== 'llama.cpp' || !options.get('ComfyGrid.llama.unload_before_generation')) return true;
            try {
                const result = await comfyGridApiClient.unloadTranslationModel(signal);
                if (!result.ok) throw new Error(result.json?.detail || `HTTP ${result.status}`);
            } catch (error) {
                if (!signal.aborted) {
                    appState.toastState.addToast({ type: 'error', message: get(t)('translation.unload_failed') + ' ' + String(error) });
                }
                return false;
            }
        } while (!signal.aborted && (translationManager.hasPendingTasks || translationManager.isTranslating));
        return !signal.aborted;
    }

    /**
     * Handle queue prompt command from ComfyGrid
     * @param batchCount - Number of batches to queue
     */
    async queuePrompt(batchCount: number): Promise<void> {
        const app = this.#app;
        if (!app || !appState.comfyUiState.available) return;
        const finishRequest = executionManager.beginExecutionRequest();
        let signal: AbortSignal | undefined;
        let isWaiting = false;
        try {
            registerWorkflowTranslations();
            signal = translationManager.cancellationSignal;
            isWaiting = translationManager.isTranslating || translationManager.hasPendingTasks;
            if (isWaiting) translationManager.incrementPendingQueue(batchCount);
            if (!(await this.#prepareGeneration(signal)) || signal.aborted) return;
            if (!appState.comfyUiState.available || app !== this.#app) return;
            await this.#app.queuePrompt(0, batchCount);
        } finally {
            if (isWaiting && !signal?.aborted) {
                translationManager.decrementPendingQueue(batchCount);
            }
            finishRequest();
        }
    }

    async nodeQueue(payload: { nodeId: string }): Promise<void> {
        const app = this.#app;
        if (!app || !appState.comfyUiState.available) return;
        const finishRequest = executionManager.beginExecutionRequest();
        let signal: AbortSignal | undefined;
        let isWaiting = false;
        try {
            registerWorkflowTranslations();
            signal = translationManager.cancellationSignal;
            isWaiting = translationManager.isTranslating || translationManager.hasPendingTasks;
            if (isWaiting) translationManager.incrementPendingQueue(1);
            if (!(await this.#prepareGeneration(signal)) || signal.aborted) return;
            if (!appState.comfyUiState.available || app !== this.#app) return;
            const { nodeId } = payload;
            await nodeQueueManager.queueOutputNodes(this.#app, nodeId);
        } finally {
            if (isWaiting && !signal?.aborted) {
                translationManager.decrementPendingQueue(1);
            }
            finishRequest();
        }
    }

    /**
     * Handle load workflow command from ComfyGrid
     * @param e - Message event containing workflow JSON string
     * @param payload
     * @param payload.filename
     * @param payload.json
     */
    async loadWorkflow(payload: { filename: string; json: unknown }): Promise<{ success: boolean; error?: string }> {
        const { filename, json } = payload;
        try {
            await this.#app.loadGraphData(json, true, true, filename, {
                showMissingNodesDialog: true,
                showMissingModelsDialog: true,
            });
            return { success: true };
        } catch (error) {
            logger.error('Failed to load workflow', error);
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    }
}
