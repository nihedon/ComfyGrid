import type { BoardId } from './board';

export type TranslationSeedMode = 'fixed' | 'random';

export type FloatingPosition = {
    x: number;
    y: number;
    w: number;
    h: number;
};

export type LayoutType = {
    graphId: string | null;
    floatingNodes: Record<string, BoardId>;
    floatingWidgets: Record<string, BoardId>;
    floatingPositions: Record<string, Record<string, FloatingPosition>>;
    fitDomNodeIds?: string[];
    wideNodeIds?: string[];
    tagWidgetIds?: string[];
    jsonWidgetIds?: string[];
    promptEditorWidgetIds?: string[];
    translateWidgetIds?: string[];
    translateModels?: Record<string, string>;
    llamaTranslateModels?: Record<string, string>;
    translateSystems?: Record<string, string>;
    translateSeedModes?: Record<string, TranslationSeedMode>;
    translateThinking?: Record<string, boolean>;
    showRenderableLessNodes?: boolean;
    showControlLessNodes?: boolean;
    showCollapsedNodes?: boolean;
    showNoteNodes?: boolean;
    commonTabBoard?: boolean;
    sortOrder: 'default' | 'name';
};
