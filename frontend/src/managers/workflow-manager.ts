import { tick } from 'svelte';
import { callLayoutChangedCallbacks } from '@/services/callback-service';
import { notifyNodeChanged } from '@/services/custom-node-service.svelte';
import { applyFloatingPositions, loadLayout, saveLayout } from '@/services/gridstack-service';
import { translationManager } from '@/services/translation-service.svelte';
import { appState } from '@/states/app-state.svelte';
import { ComfyGridGroup, ComfyGridNode } from '@/states/model-state.svelte';
import type { BoardId } from '@/types/board';
import type { ComfyGraph, ComfyGroup, ComfyNode } from '@/types/comfy-model';
import type { FloatingPosition, LayoutType } from '@/types/layout';
import type { ComfyNodeMode } from '@/types/model-shared';
import logger from '@/utils/logger';

function isGroupInGroup(child: ComfyGroup, parent: ComfyGroup): boolean {
    if (child.id === parent.id) return false;
    const [cx, cy, cw, ch] = child.boundingRect;
    const [px, py, pw, ph] = parent.boundingRect;
    const childArea = cw * ch;
    const parentArea = pw * ph;
    if (childArea <= 0 || parentArea <= childArea) return false;

    const overlapWidth = Math.max(0, Math.min(cx + cw, px + pw) - Math.max(cx, px));
    const overlapHeight = Math.max(0, Math.min(cy + ch, py + ph) - Math.max(cy, py));
    const overlapArea = overlapWidth * overlapHeight;

    return overlapArea >= childArea * 0.7;
}

function findParentGroup(child: ComfyGroup, allGroups: ComfyGroup[]): ComfyGroup | undefined {
    const candidates = allGroups
        .filter((parent) => parent.id !== child.id && isGroupInGroup(child, parent))
        .sort((a, b) => {
            const [, , aw, ah] = a.boundingRect;
            const [, , bw, bh] = b.boundingRect;
            return aw * ah - bw * bh;
        });
    return candidates[0];
}

class WorkflowManager {
    #loadedGraph?: ComfyGraph;
    #loadedWorkflowPath?: string;

    async loadCurrentWorkflow(layout?: LayoutType, { preserveTranslations = false, onlyIfChanged = false } = {}): Promise<void> {
        if (!appState.comfyUiState.isBackendConnected || !appState.bridge) return;
        const graph = appState.comfyUiState.app?.rootGraph;
        const payload = await appState.bridge?.getWorkflow();
        if (payload && appState.comfyUiState.isBackendConnected && graph === appState.comfyUiState.app?.rootGraph) {
            if (
                onlyIfChanged &&
                graph === this.#loadedGraph &&
                payload.graphId === appState.workspaceState.layout.graphId &&
                payload.workflowPath === this.#loadedWorkflowPath
            )
                return;
            await this.handleWorkflow({ ...payload, layout, preserveTranslations });
        }
    }

    async handleWorkflow(payload: {
        graphId: string;
        name: string;
        nodes: ComfyNode[];
        layout?: LayoutType;
        workflowPath?: string;
        preserveTranslations?: boolean;
    }) {
        const { graphId, nodes: comfyNodes, name, layout: customLayout, workflowPath, preserveTranslations } = payload;
        logger.info(`[WORKFLOW_LOG] handleWorkflow start: graphId=${graphId}, name="${name}", nodeCount=${comfyNodes?.length ?? 0}`);

        const app = appState.comfyUiState.app;
        const workspace = appState.workspaceState;
        const reuseNodes =
            preserveTranslations && app?.rootGraph === this.#loadedGraph && graphId === workspace.layout.graphId && workflowPath === this.#loadedWorkflowPath;
        const hasTranslations = translationManager.isTranslating || translationManager.hasPendingTasks;
        const translatedWidgets =
            reuseNodes && hasTranslations
                ? [...workspace.nodes.values()].flatMap((node) =>
                      node.widgets
                          .filter((widget) => widget.type === 'customtext' && workspace.layout.isTranslateWidget(widget.id))
                          .map((widget) => ({ widget, index: widget.index, value: widget.value, rawValue: widget.rawValue })),
                  )
                : [];
        if (app?.rootGraph) {
            app.rootGraph.extra = app.rootGraph.extra || {};
            app.rootGraph.extra.comfygrid = app.rootGraph.extra.comfygrid || {};
            if (!app.rootGraph.extra.comfygrid.layout_id) {
                app.rootGraph.extra.comfygrid.layout_id = `test_layout_${Date.now()}`;
            }
            logger.log('Injected extra.comfygrid:', app.rootGraph.extra.comfygrid);
        }
        const nodes = ComfyGridNode.sortNodesByPosition(
            comfyNodes.map((comfyNode) => {
                const existing = reuseNodes ? workspace.nodes.get(String(comfyNode.id)) : undefined;
                if (existing?.comfyNode !== comfyNode) return new ComfyGridNode(comfyNode, app);
                existing.refreshFromGraph(app);
                return existing;
            }),
        );
        if (hasTranslations) {
            const retainedNodes = new Set(nodes);
            if (
                !reuseNodes ||
                translatedWidgets.some(
                    ({ widget, index, value, rawValue }) =>
                        !retainedNodes.has(widget.node) ||
                        !widget.node.widgets.includes(widget) ||
                        widget.index !== index ||
                        widget.value !== value ||
                        widget.rawValue !== rawValue,
                )
            ) {
                translationManager.cancelAll();
            }
        }

        const expandedMap = this.#collectExpandedState(appState.workspaceState.groups);

        const comfyGroupsMap = new Map<string, ComfyGroup>();
        for (const node of nodes) {
            for (const g of node.comfyGroups) {
                if (g.id != null) {
                    comfyGroupsMap.set(String(g.id), g);
                }
            }
        }
        const allComfyGroups = Array.from(comfyGroupsMap.values());

        const gridGroupsMap = new Map<string, ComfyGridGroup>();
        for (const g of allComfyGroups) {
            const groupId = String(g.id);
            gridGroupsMap.set(
                groupId,
                new ComfyGridGroup(g, {
                    expanded: !!expandedMap.get(groupId),
                }),
            );
        }

        const rootGroups: ComfyGridGroup[] = [];
        for (const g of allComfyGroups) {
            const gridGroup = gridGroupsMap.get(String(g.id))!;
            const parentComfyGroup = findParentGroup(g, allComfyGroups);
            if (parentComfyGroup) {
                const parentGridGroup = gridGroupsMap.get(String(parentComfyGroup.id));
                if (parentGridGroup) {
                    parentGridGroup.addChild(gridGroup);
                } else {
                    rootGroups.push(gridGroup);
                }
            } else {
                rootGroups.push(gridGroup);
            }
        }

        for (const node of nodes) {
            if (node.comfyGroups.length > 0) {
                gridGroupsMap.get(String(node.comfyGroups.at(-1).id))?.addNode(node);
                node.groups = node.comfyGroups.map((g) => gridGroupsMap.get(String(g.id))).filter(Boolean);
            } else {
                let ungrouped = gridGroupsMap.get('__ungrouped__');
                if (!ungrouped) {
                    ungrouped = new ComfyGridGroup(null, {
                        expanded: expandedMap.get(undefined) ?? false,
                    });
                    gridGroupsMap.set('__ungrouped__', ungrouped);
                    rootGroups.unshift(ungrouped);
                }
                ungrouped.addNode(node);
            }
        }

        logger.trace('[WORKFLOW_LOG] groups:', {
            allComfyGroups: allComfyGroups.map((g) => ({ id: g.id, title: g.title })),
            rootGroups: rootGroups.map((rg) => ({
                id: rg.id,
                title: rg.title,
                nodeCount: rg.nodes.length,
                childGroupCount: rg.children.length,
            })),
        });

        const loadedLayout = customLayout ?? loadLayout(graphId);
        logger.trace('[WORKFLOW_LOG] loadedLayout:', loadedLayout);

        const { floatingPositions: orgFloatingPositions, floatingNodes: orgFloatingNodes, floatingWidgets: orgFloatingWidgets } = loadedLayout;

        const floatingNodes: Record<string, BoardId> = {};
        const floatingWidgets: Record<string, BoardId> = {};
        for (const node of nodes) {
            floatingNodes[node.id] = orgFloatingNodes?.[node.id] ?? '';
            node.widgets
                .filter((w) => w.type === 'customtext')
                .forEach((w) => {
                    floatingWidgets[w.id] = orgFloatingWidgets?.[w.id] ?? '';
                });
        }

        const layout: LayoutType = {
            ...loadedLayout,
            graphId: graphId,
            floatingNodes,
            floatingWidgets,
            floatingPositions: this.#rearrangeFloatingPositions(orgFloatingPositions ?? {}, nodes),
            sortOrder: loadedLayout.sortOrder ?? 'default',
        };

        workspace.clearErrorWidgets();
        workspace.setGroups(rootGroups);
        workspace.setNodes(nodes);
        workspace.layout.import(layout);

        // ComfyUI keeps the execution error for the active workflow even when Grid is hidden.
        if (app?.rootGraph.id === graphId) {
            const executionError = app.extensionManager?.lastExecutionError ?? app.lastExecutionError;
            const nodeId = executionError?.node_id == null ? undefined : String(executionError.node_id).split(':')[0];
            if (nodeId && workspace.nodes.has(nodeId)) workspace.addErrorWidget(nodeId, '');
        }
        saveLayout(layout);

        appState.name = name;
        this.#loadedGraph = app?.rootGraph;
        this.#loadedWorkflowPath = workflowPath;

        await tick();
        applyFloatingPositions(undefined, layout.floatingPositions);
        await tick();
        callLayoutChangedCallbacks();
        logger.info(`[WORKFLOW_LOG] handleWorkflow finish: graphId=${graphId}`);
    }

    handleUpdateNode(payload: { nodeId: string; silent?: boolean }) {
        if (appState.uiState.activePageId !== 'grid') return;
        const { nodeId, silent } = payload;

        const node = appState.workspaceState.getRealNode(nodeId);
        if (node) {
            node.updateWidgets(appState.comfyUiState.app);
            if (!silent) {
                setTimeout(() => {
                    notifyNodeChanged(node.id, node);
                }, 100);
            }
        }
    }

    handleUpdateMode() {
        if (appState.uiState.activePageId !== 'grid') return;
        const app = appState.comfyUiState.app;
        if (!app) return;
        for (const comfyNode of app.rootGraph.nodes) {
            const node = appState.workspaceState.getRealNode(String(comfyNode.id));
            if (node && node.mode !== comfyNode.mode) {
                node.mode = comfyNode.mode as ComfyNodeMode;
            }
        }
    }

    #rearrangeFloatingPositions(
        orgFloatingPositions: Record<string, Record<string, FloatingPosition>>,
        nodes: ComfyGridNode[],
    ): Record<string, Record<string, FloatingPosition>> {
        const validIds = new Set<string>();
        for (const node of nodes) {
            validIds.add(node.id);
            for (const widget of node.widgets) {
                validIds.add(String(widget.id));
            }
        }

        const floatingPositions: Record<string, Record<string, FloatingPosition>> = {};
        Object.entries(orgFloatingPositions).forEach(([position, gsws]) => {
            Object.entries(gsws)
                .filter(([id]) => validIds.has(id))
                .forEach(([id, gsw]) => {
                    if (!floatingPositions[position]) {
                        floatingPositions[position] = {};
                    }
                    floatingPositions[position][id] = gsw;
                });
        });
        return floatingPositions;
    }

    exportLayout() {
        if (appState.workspaceState.gridStackBoards.size === 0) return;
        if (!appState.workspaceState.layout) return;

        const layout = { comfygrid: appState.workspaceState.layout.export() };
        this.#download(layout, `[comfygrid]_${appState.name}(${appState.workspaceState.layout.graphId})_layout.json`);
    }

    exportWorkflow(workflow: Record<string, unknown>) {
        this.#download(workflow, `[comfygrid]_${appState.name}(${appState.workspaceState.layout.graphId})_workflow.json`);
    }

    exportAll(comfyUiWorkflow: Record<string, unknown>) {
        if (appState.workspaceState.gridStackBoards.size === 0) return;
        if (!appState.workspaceState.layout) return;

        const combined = {
            ...comfyUiWorkflow,
            comfygrid: appState.workspaceState.layout.export(),
        };
        this.#download(combined, `[comfygrid]_${appState.name}(${appState.workspaceState.layout.graphId}).json`);
    }

    #download(data: Record<string, unknown>, fileName: string) {
        const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(data, null, 2));
        const dlAnchorElem = document.createElement('a');
        dlAnchorElem.setAttribute('href', dataStr);
        dlAnchorElem.setAttribute('download', fileName);
        dlAnchorElem.click();
        dlAnchorElem.remove();
    }

    #collectExpandedState(groups: readonly ComfyGridGroup[]): Map<string | undefined, boolean> {
        const map = new Map<string | undefined, boolean>();
        for (const group of groups) {
            map.set(group.id, group.expanded);
            if (group.children.length > 0) {
                for (const [key, value] of this.#collectExpandedState(group.children)) {
                    map.set(key, value);
                }
            }
        }
        return map;
    }
}

export const workflowManager = new WorkflowManager();
