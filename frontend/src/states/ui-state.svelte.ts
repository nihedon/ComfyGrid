export type PageId = 'grid' | 'comfyui' | 'files' | 'image-info' | 'viewer' | 'settings';

class UIState {
    #activePageId: PageId = $state('grid');
    #activeGridTabId: string = $state('__ungrouped__');
    #isDragging: boolean = $state(false);
    #needRefresh: boolean = $state(false);
    workflowMenuOpen = $state(false);
    #fileToOpenInImageInfo: File | null = $state(null);
    #metadataToOpenInImageInfo: Record<string, string> | null = $state(null);

    get activePageId(): PageId {
        return this.#activePageId;
    }
    set activePageId(activePageId: PageId) {
        this.#activePageId = activePageId;
    }

    get activeGridTabId(): string {
        return this.#activeGridTabId;
    }
    set activeGridTabId(activeGridTabId: string) {
        this.#activeGridTabId = activeGridTabId;
    }

    get needRefresh(): boolean {
        return this.#needRefresh;
    }
    set needRefresh(needRefresh: boolean) {
        this.#needRefresh = needRefresh;
    }

    get isDragging(): boolean {
        return this.#isDragging;
    }
    set isDragging(isDragging: boolean) {
        this.#isDragging = isDragging;
    }

    get fileToOpenInImageInfo(): File | null {
        return this.#fileToOpenInImageInfo;
    }
    set fileToOpenInImageInfo(file: File | null) {
        this.#fileToOpenInImageInfo = file;
    }

    get metadataToOpenInImageInfo(): Record<string, string> | null {
        return this.#metadataToOpenInImageInfo;
    }
    set metadataToOpenInImageInfo(metadata: Record<string, string> | null) {
        this.#metadataToOpenInImageInfo = metadata;
    }
}

export const uiState = new UIState();
