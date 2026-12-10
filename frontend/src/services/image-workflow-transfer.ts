import { get } from 'svelte/store';
import { t } from '@/i18n/i18n';
import { workflowManager } from '@/managers/workflow-manager';
import { appState } from '@/states/app-state.svelte';
import logger from '@/utils/logger';
import { getWorkflowLayout } from '@/utils/workflow-layout';

export async function transferImageWorkflow(currentFileName: string | null, currentWorkflowJson: Record<string, unknown> | null, comfygrid: unknown) {
    if (!appState.comfyUiState.available) return;
    const translate = get(t);
    if (!currentFileName || !currentWorkflowJson) {
        appState.toastState.addToast({ type: 'warning', message: translate('toast.no_workflow_found') });
        return;
    }

    const layout = getWorkflowLayout(currentWorkflowJson, comfygrid);

    const ret = await appState.bridge?.loadWorkflow({
        filename: currentFileName,
        json: currentWorkflowJson,
    });

    if (ret?.success) {
        appState.toastState.addToast({ type: 'success', message: translate('toast.workflow_applied') });
        await workflowManager.loadCurrentWorkflow(layout);

        if (layout) {
            appState.toastState.addToast({ type: 'success', message: translate('toast.layout_applied') });
        } else {
            appState.toastState.addToast({ type: 'info', message: translate('toast.no_layout_found') });
        }
        appState.uiState.activePageId = 'grid';
    } else {
        logger.error('Failed to apply workflow:', ret?.error);
        appState.toastState.addToast({ type: 'error', message: translate('toast.workflow_apply_failed') });
    }
}
