import type { INodeInputSlot, LGraph, LGraphCanvas, LGraphGroup, LGraphNode } from 'litegraph.js';
import type { ExecutionErrorPayload } from './comfy-event-payload';
import type { ComfyWorkflowApi } from './comfy-workflow';
import type { ComfyExtension, ComfyLink, ImageInfo, PromptData, QueuePromptResponse, WidgetContext } from './model-shared';

interface ComfyInputNodeSlot extends INodeInputSlot {
    widget?: ComfyWidget;
}

export interface ComfyCanvas extends LGraphCanvas {
    graph: ComfyGraph;
    animateToBounds: (
        rectangle: number[],
        param?: {
            duration?: number;
            zoom?: number;
            easing?: 'linear' | 'easeInQuad' | 'easeOutQuad' | 'easeInOutQuad';
        },
    ) => void;
}

export interface ComfyApp {
    extensionManager?: { readonly lastExecutionError?: ExecutionErrorPayload | null };
    readonly lastExecutionError?: ExecutionErrorPayload | null;
    ui?: { settings?: { getSettingValue?: (id: string) => unknown } };
    comfyGridWorkflows?: ComfyWorkflowApi;
    comfyGridDomWidgets?: ComfyDomWidgetApi;
    /** @deprecated use rootGraph instead */
    graph: ComfyGraph;
    rootGraph: ComfyGraph;
    canvas: ComfyCanvas;
    loadGraphData(
        json: unknown,
        arg1: boolean,
        arg2: boolean,
        filename: string,
        arg4: { showMissingNodesDialog: boolean; showMissingModelsDialog: boolean },
    ): unknown;
    queuePrompt: (number: number, batchCount?: number) => Promise<QueuePromptResponse>;
    registerExtension: (extension: ComfyExtension) => void;
    refreshComboInNodes: () => Promise<void>;
}

export interface ComfyDomWidgetApi {
    getWidgetElement(node: ComfyNode, widget: ComfyWidget): HTMLElement | null;
    invalidateWidget?(node: ComfyNode, widget: ComfyWidget): void;
    refreshInvalidatedWidgets?(): Promise<number>;
    dispose(): void;
}

export interface ComfyApi {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    socket: any;
    queuePrompt: (index: number, prompt: PromptData, ...args: unknown[]) => Promise<QueuePromptResponse>;
    addEventListener: (event: string, callback: (e: CustomEvent) => void) => void;
    fetchApi(route: string, options?: RequestInit): Promise<Response>;
}

export interface ComfyGraph extends LGraph {
    id: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    extra?: Record<string, any>;
    nodes: ComfyNode[];
    groups: ComfyGroup[];
    getNodeById: (id: string | number) => ComfyNode | undefined;
    getLink: (linkId: number) => ComfyLink | null;
}

export interface ComfyGroup extends LGraphGroup {
    id: string;
    boundingRect: [number, number, number, number];
}

export interface ComfyNode extends LGraphNode {
    showAdvanced?: boolean;
    block_delete?: boolean;
    ignore_remove?: boolean;
    connectInputToOutput?: () => boolean | undefined;
    boundingRect: number[];
    readonly collapsed: boolean;
    widgets: ComfyWidget[];
    inputs: ComfyInputNodeSlot[];
    images?: ImageInfo[];
    preview?: string[];
    previewMediaType?: string;
    subgraph?: ComfyGraph;
    constructor: {
        name: string;
        nodeData?: { output_node?: boolean; inputs?: Record<string, { tooltip?: string }> };
        comfyClass?: string;
    };
    isSubgraphNode?: () => boolean;
    onDrawBackground?: () => void;
    pasteFiles?: (files: File[]) => void;
}

export interface ComfyWidget {
    name: string;
    type: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    value?: any;
    label?: string;
    options?: {
        advanced?: boolean;
        // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type
        values?: string[] | Function;
        [key: string]: unknown;
    };
    disabled: boolean;
    hidden?: boolean;
    advanced?: boolean;
    image?: ImageInfo;
    element?: HTMLElement & { disabled: boolean; readOnly: boolean; placeholder: string };
    inputEl?: HTMLElement & { disabled: boolean; readOnly: boolean; placeholder: string };
    constructor: { name: string };
    setValue?: (value: unknown, ctx: WidgetContext) => void;
    callback?: (value: unknown) => void;
    hitAreas?: Record<string, unknown>;
}
