import type { GridStack, GridStackWidget } from 'gridstack';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { BoardId } from '@/types/board';
import type { FloatingPosition, LayoutType, TranslationSeedMode } from '@/types/layout';
import logger from '@/utils/logger';
import { appState } from './app-state.svelte';
import type { ComfyGridGroup, ComfyGridNode, ComfyGridWidget } from './model-state.svelte';

export class Layout {
    #graphId = $state<string | null>(null);
    readonly #floatingNodes = new SvelteMap<string, BoardId>();
    readonly #floatingWidgets = new SvelteMap<string, BoardId>();
    readonly #floatingPositions = new SvelteMap<string, Record<string, FloatingPosition>>();
    readonly #tagWidgetIds = new SvelteSet<string>();
    readonly #fitDomNodeIds = new SvelteSet<string>();
    readonly #wideNodeIds = new SvelteSet<string>();
    readonly #jsonWidgetIds = new SvelteSet<string>();
    readonly #promptEditorWidgetIds = new SvelteSet<string>();
    readonly #translateWidgetIds = new SvelteSet<string>();
    readonly #llamaTranslateModels = new SvelteMap<string, string>();
    readonly #translateModels = new SvelteMap<string, string>();
    readonly #translateSystems = new SvelteMap<string, string>();
    readonly #translateSeedModes = new SvelteMap<string, TranslationSeedMode>();
    readonly #translateThinking = new SvelteMap<string, boolean>();
    #showRenderableLessNodes = $state<boolean>(false);
    #showControlLessNodes = $state<boolean>(false);
    #showCollapsedNodes = $state<boolean>(false);
    #showNoteNodes = $state<boolean>(false);
    #commonTabBoard = $state<boolean>(false);
    #sortOrder = $state<'default' | 'name'>('default');

    get graphId() {
        return this.#graphId;
    }
    get floatingNodes(): ReadonlyMap<string, BoardId> {
        return this.#floatingNodes;
    }
    get floatingWidgets(): ReadonlyMap<string, BoardId> {
        return this.#floatingWidgets;
    }
    get floatingPositions(): ReadonlyMap<string, Record<string, FloatingPosition>> {
        return this.#floatingPositions;
    }
    isTagWidget(widgetId: string): boolean {
        return this.#tagWidgetIds.has(widgetId);
    }
    isDomFitNode(nodeId: string): boolean {
        return this.#fitDomNodeIds.has(nodeId);
    }
    isWideNode(nodeId: string): boolean {
        return this.#wideNodeIds.has(nodeId);
    }
    setWideNode(nodeId: string, enabled: boolean) {
        if (enabled) this.#wideNodeIds.add(nodeId);
        else this.#wideNodeIds.delete(nodeId);
    }
    setDomFitNode(nodeId: string, enabled: boolean) {
        if (enabled) this.#fitDomNodeIds.add(nodeId);
        else this.#fitDomNodeIds.delete(nodeId);
    }
    isJsonWidget(widgetId: string): boolean {
        return this.#jsonWidgetIds.has(widgetId);
    }
    isPromptEditorWidget(widgetId: string): boolean {
        return this.#promptEditorWidgetIds.has(widgetId);
    }
    setPromptEditorWidget(widgetId: string, enabled: boolean) {
        if (enabled) this.#promptEditorWidgetIds.add(widgetId);
        else this.#promptEditorWidgetIds.delete(widgetId);
    }
    setJsonWidget(widgetId: string, enabled: boolean) {
        if (enabled) this.#jsonWidgetIds.add(widgetId);
        else this.#jsonWidgetIds.delete(widgetId);
    }
    isTranslateWidget(widgetId: string): boolean {
        return this.#translateWidgetIds.has(widgetId);
    }
    get translateWidgetIds(): ReadonlySet<string> {
        return this.#translateWidgetIds;
    }
    private get activeTranslateModels() {
        return appState.optionState.get('ComfyGrid.translation.engine') === 'llama.cpp' ? this.#llamaTranslateModels : this.#translateModels;
    }
    getTranslateModel(widgetId: string): string | undefined {
        return this.activeTranslateModels.get(widgetId);
    }
    setTranslateModel(widgetId: string, model: string) {
        if (model) {
            this.activeTranslateModels.set(widgetId, model);
        } else {
            this.activeTranslateModels.delete(widgetId);
        }
    }
    getTranslateSystem(widgetId: string): string | undefined {
        return this.#translateSystems.get(widgetId);
    }
    setTranslateSystem(widgetId: string, system: string) {
        if (system) {
            this.#translateSystems.set(widgetId, system);
        } else {
            this.#translateSystems.delete(widgetId);
        }
    }
    getTranslateSeedMode(widgetId: string): TranslationSeedMode | undefined {
        return this.#translateSeedModes.get(widgetId);
    }
    setTranslateSeedMode(widgetId: string, mode: TranslationSeedMode | '') {
        if (mode) {
            this.#translateSeedModes.set(widgetId, mode);
        } else {
            this.#translateSeedModes.delete(widgetId);
        }
    }
    getTranslateThinking(widgetId: string): boolean | undefined {
        return this.#translateThinking.get(widgetId);
    }
    setTranslateThinking(widgetId: string, think: boolean | undefined) {
        if (think === undefined) this.#translateThinking.delete(widgetId);
        else this.#translateThinking.set(widgetId, think);
    }
    get showRenderableLessNodes() {
        return this.#showRenderableLessNodes;
    }
    get showControlLessNodes() {
        return this.#showControlLessNodes;
    }
    get showCollapsedNodes() {
        return this.#showCollapsedNodes;
    }
    get showNoteNodes() {
        return this.#showNoteNodes;
    }
    get commonTabBoard() {
        return this.#commonTabBoard;
    }
    get sortOrder() {
        return this.#sortOrder;
    }

    set graphId(graphId: string) {
        this.#graphId = graphId;
    }
    setFloatingNodes(nodeId: string, boardId: BoardId) {
        logger.trace(`[LAYOUT_LOG] setFloatingNodes: nodeId=${nodeId}, boardId="${boardId}"`);
        if (boardId) {
            this.#floatingNodes.set(nodeId, boardId);
        } else {
            this.#floatingNodes.delete(nodeId);
        }
    }
    deleteFloatingNode(nodeId: string) {
        this.#floatingNodes.delete(nodeId);
    }
    setFloatingWidgets(widgetId: string, boardId: BoardId) {
        logger.trace(`[LAYOUT_LOG] setFloatingWidgets: widgetId=${widgetId}, boardId="${boardId}"`);
        if (boardId) {
            this.#floatingWidgets.set(widgetId, boardId);
        } else {
            this.#floatingWidgets.delete(widgetId);
        }
    }
    deleteFloatingWidget(widgetId: string) {
        logger.trace(`[LAYOUT_LOG] deleteFloatingWidget: widgetId=${widgetId}`);
        this.#floatingWidgets.delete(widgetId);
    }
    updateFloatingPosition(boardId: string, id: string, pos: FloatingPosition) {
        let boardMap = this.#floatingPositions.get(boardId);
        if (!boardMap) {
            boardMap = {};
            this.#floatingPositions.set(boardId, boardMap);
        }
        boardMap[id] = { ...boardMap[id], ...pos };
        logger.trace(`[LAYOUT_LOG] updateFloatingPosition: board="${boardId}", id="${id}"`, boardMap[id]);
    }
    addTagWidgetId(widgetId: string) {
        this.#tagWidgetIds.add(widgetId);
    }
    deleteTagWidgetId(widgetId: string) {
        this.#tagWidgetIds.delete(widgetId);
    }
    addTranslateWidgetId(widgetId: string) {
        this.#translateWidgetIds.add(widgetId);
    }
    deleteTranslateWidgetId(widgetId: string) {
        this.#translateWidgetIds.delete(widgetId);
    }
    set showRenderableLessNodes(val: boolean) {
        this.#showRenderableLessNodes = val;
    }
    set showControlLessNodes(val: boolean) {
        this.#showControlLessNodes = val;
    }
    set showCollapsedNodes(val: boolean) {
        this.#showCollapsedNodes = val;
    }
    set showNoteNodes(val: boolean) {
        this.#showNoteNodes = val;
    }
    set commonTabBoard(val: boolean) {
        this.#commonTabBoard = val;
    }
    setDisplayOption(option: 'commonTabBoard' | 'showNoteNodes' | 'showCollapsedNodes' | 'showControlLessNodes' | 'showRenderableLessNodes', value: boolean) {
        this[option] = value;
    }
    set sortOrder(sortOrder: 'default' | 'name') {
        this.#sortOrder = sortOrder;
    }

    export(): LayoutType {
        const nodes = appState.workspaceState.nodes;
        const hasNodes = nodes.size > 0;
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const validNodeIds = new Set<string>();
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const validWidgetIds = new Set<string>();

        if (hasNodes) {
            for (const node of nodes.values()) {
                validNodeIds.add(String(node.id));
                for (const widget of node.widgets) {
                    validWidgetIds.add(String(widget.id));
                }
            }

            for (const key of this.#llamaTranslateModels.keys()) {
                if (!validWidgetIds.has(key)) this.#llamaTranslateModels.delete(key);
            }
            for (const key of Array.from(this.#translateModels.keys())) {
                if (!validWidgetIds.has(key)) this.#translateModels.delete(key);
            }
            for (const key of Array.from(this.#translateSystems.keys())) {
                if (!validWidgetIds.has(key)) this.#translateSystems.delete(key);
            }
            for (const key of Array.from(this.#translateSeedModes.keys())) {
                if (!validWidgetIds.has(key)) this.#translateSeedModes.delete(key);
            }
            for (const key of Array.from(this.#translateThinking.keys())) {
                if (!validWidgetIds.has(key)) this.#translateThinking.delete(key);
            }
            for (const id of Array.from(this.#translateWidgetIds)) {
                if (!validWidgetIds.has(id)) this.#translateWidgetIds.delete(id);
            }
            for (const id of Array.from(this.#tagWidgetIds)) {
                if (!validWidgetIds.has(id)) this.#tagWidgetIds.delete(id);
            }
            for (const id of Array.from(this.#jsonWidgetIds)) {
                if (!validWidgetIds.has(id)) this.#jsonWidgetIds.delete(id);
            }
            for (const id of Array.from(this.#promptEditorWidgetIds)) {
                if (!validWidgetIds.has(id)) this.#promptEditorWidgetIds.delete(id);
            }
            for (const key of Array.from(this.#floatingNodes.keys())) {
                if (!validNodeIds.has(key)) this.#floatingNodes.delete(key);
            }
            for (const id of this.#fitDomNodeIds) {
                if (!validNodeIds.has(id)) this.#fitDomNodeIds.delete(id);
            }
            for (const id of this.#wideNodeIds) {
                if (!validNodeIds.has(id)) this.#wideNodeIds.delete(id);
            }
            for (const key of Array.from(this.#floatingWidgets.keys())) {
                if (!validWidgetIds.has(key)) this.#floatingWidgets.delete(key);
            }
        }

        const allBoardLayouts: Record<string, Record<string, FloatingPosition>> = {};
        for (const [boardId, positions] of this.#floatingPositions) {
            const key = boardId.split('-')[0];
            const retained = Object.fromEntries(Object.entries(positions).filter(([id]) => !hasNodes || validNodeIds.has(id) || validWidgetIds.has(id)));
            allBoardLayouts[key] = { ...allBoardLayouts[key], ...retained };
        }
        for (const [boardId, grid] of appState.workspaceState.gridStackBoards) {
            const layout = (grid.save(true) ?? []) as GridStackWidget[];
            const idKeyLayout = layout.reduce(
                (acc, item) => {
                    if (!hasNodes || validNodeIds.has(item.id) || validWidgetIds.has(item.id)) {
                        acc[item.id] = {
                            x: item.x,
                            y: item.y,
                            w: item.w ?? 1,
                            h: item.h ?? 1,
                        };
                    }
                    return acc;
                },
                {} as Record<string, FloatingPosition>,
            );
            const key = boardId.split('-')[0];
            allBoardLayouts[key] = { ...allBoardLayouts[key], ...idKeyLayout };
        }

        const exported = {
            graphId: this.#graphId,
            fitDomNodeIds: [...this.#fitDomNodeIds],
            wideNodeIds: [...this.#wideNodeIds],
            floatingPositions: allBoardLayouts,
            floatingNodes: Object.fromEntries(Array.from(this.#floatingNodes.entries()).filter(([, boardId]) => Boolean(boardId))),
            floatingWidgets: Object.fromEntries(Array.from(this.#floatingWidgets.entries()).filter(([, boardId]) => Boolean(boardId))),
            tagWidgetIds: [...this.#tagWidgetIds],
            jsonWidgetIds: [...this.#jsonWidgetIds],
            promptEditorWidgetIds: [...this.#promptEditorWidgetIds],
            translateWidgetIds: [...this.#translateWidgetIds],
            llamaTranslateModels: Object.fromEntries(this.#llamaTranslateModels),
            translateModels: Object.fromEntries(Array.from(this.#translateModels.entries()).filter(([, v]) => Boolean(v))),
            translateSystems: Object.fromEntries(Array.from(this.#translateSystems.entries()).filter(([, v]) => Boolean(v))),
            translateSeedModes: Object.fromEntries(this.#translateSeedModes),
            translateThinking: Object.fromEntries(this.#translateThinking),
            showRenderableLessNodes: this.#showRenderableLessNodes,
            showControlLessNodes: this.#showControlLessNodes,
            showCollapsedNodes: this.#showCollapsedNodes,
            showNoteNodes: this.#showNoteNodes,
            commonTabBoard: this.#commonTabBoard,
            sortOrder: this.#sortOrder,
        };
        logger.trace('[LAYOUT_LOG] Layout.export result:', exported);
        return exported;
    }

    import(layout: LayoutType & { codeMirrorWidgetIds?: string[] }) {
        logger.trace('[LAYOUT_LOG] Layout.import payload:', layout);
        this.#graphId = layout.graphId;
        this.#wideNodeIds.clear();
        for (const id of layout.wideNodeIds ?? []) this.#wideNodeIds.add(id);
        this.#fitDomNodeIds.clear();
        for (const id of layout.fitDomNodeIds ?? []) this.#fitDomNodeIds.add(id);
        this.#floatingNodes.clear();
        Object.entries(layout.floatingNodes).forEach(([key, value]) => {
            this.#floatingNodes.set(key, value);
        });
        this.#floatingWidgets.clear();
        Object.entries(layout.floatingWidgets).forEach(([key, value]) => {
            this.#floatingWidgets.set(key, value);
        });
        this.#floatingPositions.clear();
        Object.entries(layout.floatingPositions).forEach(([key, value]) => {
            this.#floatingPositions.set(key, value);
        });
        this.#tagWidgetIds.clear();
        this.#jsonWidgetIds.clear();
        this.#promptEditorWidgetIds.clear();
        const promptIds = layout.promptEditorWidgetIds ?? [...(layout.codeMirrorWidgetIds ?? []), ...(layout.tagWidgetIds ?? [])];
        for (const id of promptIds) {
            if (!layout.jsonWidgetIds?.includes(id) && !layout.translateWidgetIds?.includes(id)) this.#promptEditorWidgetIds.add(id);
        }
        (layout.jsonWidgetIds ?? []).forEach((id) => this.#jsonWidgetIds.add(id));
        (layout.tagWidgetIds ?? []).forEach((widgetId) => {
            this.#tagWidgetIds.add(widgetId);
        });
        if (layout.promptEditorWidgetIds === undefined) {
            for (const id of layout.codeMirrorWidgetIds ?? []) this.#tagWidgetIds.add(id);
        }
        this.#translateWidgetIds.clear();
        (layout.translateWidgetIds ?? []).forEach((widgetId) => {
            this.#translateWidgetIds.add(widgetId);
        });
        this.#llamaTranslateModels.clear();
        for (const [key, value] of Object.entries(layout.llamaTranslateModels ?? {})) this.#llamaTranslateModels.set(key, value);
        this.#translateModels.clear();
        Object.entries(layout.translateModels ?? {}).forEach(([key, value]) => {
            this.#translateModels.set(key, value);
        });
        this.#translateSystems.clear();
        Object.entries(layout.translateSystems ?? {}).forEach(([key, value]) => {
            this.#translateSystems.set(key, value);
        });
        this.#translateSeedModes.clear();
        Object.entries(layout.translateSeedModes ?? {}).forEach(([key, value]) => {
            if (value === 'fixed' || value === 'random') this.#translateSeedModes.set(key, value);
        });
        this.#translateThinking.clear();
        for (const [key, value] of Object.entries(layout.translateThinking ?? {})) {
            if (typeof value === 'boolean') this.#translateThinking.set(key, value);
        }
        if (layout.showRenderableLessNodes !== undefined) {
            this.#showRenderableLessNodes = layout.showRenderableLessNodes;
        } else {
            this.#showRenderableLessNodes = false;
        }

        if (layout.showControlLessNodes !== undefined) {
            this.#showControlLessNodes = layout.showControlLessNodes;
        } else {
            this.#showControlLessNodes = false;
        }

        if (layout.showCollapsedNodes !== undefined) {
            this.#showCollapsedNodes = layout.showCollapsedNodes;
        } else {
            this.#showCollapsedNodes = false;
        }
        this.#showNoteNodes = layout.showNoteNodes ?? false;
        this.#commonTabBoard = layout.commonTabBoard ?? false;
        this.#sortOrder = layout.sortOrder ?? 'default';
    }
}

class WorkspaceState {
    readonly #gridStackBoards = new SvelteMap<string, GridStack>();
    #groups: ComfyGridGroup[] = $state([]);
    readonly #nodes = new SvelteMap<string, ComfyGridNode>();
    readonly #layout = $state<Layout>(new Layout());
    readonly #errorWidgets = new SvelteMap<string, Set<string>>();

    nodeModes = $derived(Object.fromEntries(Array.from(this.#nodes.entries()).map(([id, node]) => [id, node.mode])));

    get gridStackBoards(): ReadonlyMap<string, GridStack> {
        return this.#gridStackBoards;
    }
    get groups(): ReadonlyArray<ComfyGridGroup> {
        return this.#groups;
    }
    get nodes(): ReadonlyMap<string, ComfyGridNode> {
        return this.#nodes;
    }
    getRealNode(nodeId: string) {
        if (nodeId.includes(':')) {
            nodeId = nodeId.split(':').at(-1);
        }
        return this.#nodes.get(nodeId);
    }
    getTopNode(nodeId: string) {
        if (nodeId.includes(':')) {
            nodeId = nodeId.split(':').at(0);
        }
        return this.#nodes.get(nodeId);
    }
    #getNodes(nodeId: string) {
        const nodeIds = nodeId.split(':');
        return nodeIds.map((n) => this.getRealNode(n)).filter(Boolean);
    }
    getAllNodes(nodeIds: string[]) {
        const entries = nodeIds.flatMap((n) => this.#getNodes(n)).map((n) => [n.id, n] as const);

        return [...new Map(entries).values()];
    }
    get layout(): Readonly<Layout> {
        return this.#layout;
    }
    get errorWidgets(): ReadonlyMap<string, ReadonlySet<string>> {
        const errors = new SvelteMap(this.#errorWidgets);
        for (const node of this.#nodes.values()) {
            if (!node.invalidWidgetIds.length) continue;
            errors.set(node.id, new Set([...(errors.get(node.id) ?? []), ...node.invalidWidgetIds]));
        }
        return errors;
    }

    setGridStackBoard(key: string, gridStack: GridStack) {
        this.#gridStackBoards.set(key, gridStack);
    }
    deleteGridStackBoard(key: string) {
        this.#gridStackBoards.delete(key);
    }

    setGroups(groups: ComfyGridGroup[]) {
        this.#groups = groups;
    }

    setNodes(nodes: ComfyGridNode[]) {
        this.#nodes.clear();
        for (const node of nodes) {
            this.#nodes.set(node.id, node);
        }
    }

    addErrorWidget(nodeId: string, widgetId: string) {
        if (!this.#errorWidgets.has(nodeId)) {
            this.#errorWidgets.set(nodeId, new SvelteSet<string>());
        }
        this.#errorWidgets.get(nodeId).add(widgetId);
    }

    deleteErrorWidget(nodeId: string, widgetId: string) {
        if (!this.#errorWidgets.has(nodeId)) {
            return;
        }
        const errorWidgets = this.#errorWidgets.get(nodeId);
        errorWidgets.delete(widgetId);
        if (errorWidgets.size === 0) {
            this.#errorWidgets.delete(nodeId);
        }
    }

    clearErrorWidgets() {
        this.#errorWidgets.clear();
    }

    hasErrorNode(nodeId: string) {
        return this.#errorWidgets.has(nodeId) || Boolean(this.#nodes.get(nodeId)?.invalidWidgetIds.length);
    }

    hasErrorWidget(nodeId: string, widgetId: string) {
        return Boolean(this.#errorWidgets.get(nodeId)?.has(widgetId) || this.#nodes.get(nodeId)?.invalidWidgetIds.includes(widgetId));
    }

    getLogicalNodes(groupId?: string): ComfyGridNode[] {
        if (!groupId || groupId === '__ungrouped__') {
            return this.#groups.filter((g) => !g.isTabify).flatMap((g) => g.nodes);
        }
        const group = this.#groups.find((g) => g.id === groupId);
        return group ? [...group.nodes] : [];
    }

    getEffectiveNodes(boardTarget: BoardId | 'default' = '', groupId?: string): ComfyGridNode[] {
        const commonTabBoard = this.#layout.commonTabBoard;

        const nodeTabMap = this.nodeTabMap;

        return Array.from(this.#nodes.values()).filter((node) => {
            if (!node.isVisible) return false;

            const floatingBoard = this.#layout.floatingNodes.get(node.id);
            const tabId = nodeTabMap.get(node.id) ?? '__ungrouped__';

            if (floatingBoard) {
                if (boardTarget === 'Global') return floatingBoard === 'Global';
                if (boardTarget === 'Tab') {
                    if (commonTabBoard) return floatingBoard === 'Tab';
                    return floatingBoard === 'Tab' && (groupId === undefined || tabId === groupId);
                }
                return false;
            }

            if (boardTarget === '' || boardTarget === 'default') {
                return tabId === '__ungrouped__';
            }

            return false;
        });
    }

    get nodeGroupMap(): ReadonlyMap<string, ComfyGridGroup> {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const map = new Map<string, ComfyGridGroup>();
        const traverseGroup = (g: ComfyGridGroup) => {
            for (const n of g.nodes) {
                map.set(n.id, g);
            }
            for (const child of g.children) {
                traverseGroup(child);
            }
        };
        for (const g of this.#groups) {
            traverseGroup(g);
        }
        return map;
    }

    getGroup(groupId: string): ComfyGridGroup | undefined {
        return this.#groups.find((g) => g.id === groupId);
    }

    get nodeTabMap(): ReadonlyMap<string, string> {
        // Nested groups share the tab of their top-level group.
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const map = new Map<string, string>();
        for (const group of this.#groups) {
            const tabId = group.isTabify ? group.id : '__ungrouped__';
            for (const node of group.allNodes) {
                map.set(node.id, tabId);
            }
        }
        return map;
    }

    hasEffectiveNodes(boardTarget: BoardId | 'default' = '', groupId?: string): boolean {
        if (this.getEffectiveNodes(boardTarget, groupId).length > 0) {
            return true;
        }
        return (boardTarget === 'Global' || boardTarget === 'Tab') && this.getEffectiveWidgets(boardTarget, groupId).length > 0;
    }

    getEffectiveWidgets(boardTarget: BoardId, groupId?: string): Array<{ node: ComfyGridNode; widget: ComfyGridWidget }> {
        const result: Array<{ node: ComfyGridNode; widget: ComfyGridWidget }> = [];
        const commonTabBoard = this.#layout.commonTabBoard;
        const nodeTabMap = this.nodeTabMap;
        for (const node of this.#nodes.values()) {
            if (!node.isFloatingVisible) continue;
            const tabId = nodeTabMap.get(node.id) ?? '__ungrouped__';
            if (boardTarget === 'Tab' && !commonTabBoard && groupId !== undefined && tabId !== groupId) continue;
            for (const widget of node.widgets) {
                if (widget.type === 'customtext' && this.#layout.floatingWidgets.get(widget.id) === boardTarget) {
                    result.push({ node, widget });
                }
            }
        }
        return result;
    }

    hasTabContent(tabId: string): boolean {
        const commonTabBoard = this.#layout.commonTabBoard;

        if (tabId === '__ungrouped__') {
            const hasDefaultNodes = this.getEffectiveNodes('default').length > 0;
            const hasTabBoardNodes = this.hasEffectiveNodes('Tab', commonTabBoard ? undefined : '__ungrouped__');
            return hasDefaultNodes || hasTabBoardNodes;
        }

        const group = this.getGroup(tabId);
        if (!group) return false;

        const hasGroupVisibleNodes = group.hasVisibleNodes;
        const hasFloatingOnThisTab = !commonTabBoard && this.hasEffectiveNodes('Tab', tabId);

        return hasGroupVisibleNodes || hasFloatingOnThisTab;
    }

    hasTabError(tabId: string): boolean {
        const tabNodes = this.getTabNodes(tabId);
        return tabNodes.some((n) => this.hasErrorNode(n.id));
    }

    getTabNodes(tabId: string): ComfyGridNode[] {
        const commonTabBoard = this.#layout.commonTabBoard;

        if (tabId === '__ungrouped__') {
            const nodes = [...this.getEffectiveNodes('default')];
            nodes.push(...this.getEffectiveNodes('Tab', commonTabBoard ? undefined : '__ungrouped__'));
            return nodes;
        }

        const nodes = !commonTabBoard ? this.getEffectiveNodes('Tab', tabId) : [];
        const group = this.#groups.find((g) => g.id === tabId);
        if (group) {
            const nonFloatingNodes = group.allNodes.filter((n) => !this.#layout.floatingNodes.get(n.id));
            nodes.push(...nonFloatingNodes);
        }
        return nodes;
    }

    getTabModeSet(tabId: string): Set<number> {
        const tabNodes = this.getTabNodes(tabId);
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const modeSet = new Set<number>();
        for (const node of tabNodes) {
            modeSet.add(node.mode);
        }
        return modeSet;
    }

    isTabExecuting(tabId: string): boolean {
        const tabNodes = this.getTabNodes(tabId);
        return tabNodes.some((n) => appState.executionState.runningNodeId === n.id);
    }

    getDefaultTabModeSet(): Set<number> {
        const nonTabifiedGroups = this.#groups.filter((g) => !g.isTabify);
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const modeSet = new Set<number>();
        for (const g of nonTabifiedGroups) {
            for (const mode of g.modeSet) {
                modeSet.add(mode);
            }
        }
        return modeSet;
    }
}

export const workspaceState = new WorkspaceState();
