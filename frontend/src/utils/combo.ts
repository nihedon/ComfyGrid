import type { ModelTypes } from '@/states/storage-state.svelte';

export function getComboModelDirInfo(widgetName: string, nodeType: string): { dir: ModelTypes; subdirs: string[] } | null {
    const name = widgetName.toLowerCase();
    if (name.includes('unet_name') || name.includes('ckpt_name') || name.includes('gguf_name')) {
        return { dir: 'models', subdirs: ['checkpoints', 'diffusion_models', 'unet'] };
    } else if (name.includes('vae_name')) {
        return { dir: 'models', subdirs: ['vae'] };
    } else if (name.includes('clip_name')) {
        if (nodeType.toLowerCase().indexOf('clipvision') >= 0) {
            return { dir: 'models', subdirs: ['clip_vision'] };
        } else {
            return { dir: 'models', subdirs: ['clip', 'text_encoders'] };
        }
    } else if (name.includes('hypernetwork_name')) {
        return { dir: 'models', subdirs: ['hypernetworks'] };
    } else if (name.startsWith('lora_') || name.includes('lora_name')) {
        return { dir: 'models', subdirs: ['loras'] };
    } else if (name.includes('control_net_name') || name.includes('controlnet')) {
        return { dir: 'models', subdirs: ['controlnet'] };
    } else if (name.includes('yolo_model') || name.includes('vitpose_model')) {
        return { dir: 'models', subdirs: ['detection'] };
    } else if (name.includes('video') || name.includes('movie') || name.includes('anim')) {
        return { dir: 'videos', subdirs: [] };
    } else if (name.includes('image') || name === 'file') {
        return { dir: 'images', subdirs: [] };
    }
    return null;
}

export function acceptsUnlistedValue(value: string, fixedValues: readonly (string | number)[] = []): boolean {
    return value.toLocaleLowerCase() === 'none' || value.startsWith('Select ') || fixedValues.some((item) => String(item) === value);
}
