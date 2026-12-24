import type { LaunchField } from './launch-args';

const toggle = (id: string): LaunchField => ({ id, type: 'switch', flags: ['--' + id] });
const mode = (id: string, flags: string): LaunchField => ({ id, type: 'mode', flags: flags.split(' ').map((name) => '--' + name) });
const choices = (id: string, values: string): LaunchField => ({ ...toggle(id), type: 'value', values: values.split(' ') });
const text = (id: string, placeholder?: string): LaunchField => ({ ...toggle(id), type: 'text', placeholder });
const number = (id: string, min = 1, step: number | 'any' = 1, placeholder?: string): LaunchField => ({
    ...toggle(id),
    type: 'number',
    min,
    step,
    placeholder,
});

export const lruSize = number('cache-lru');

export const launchGroups = [
    {
        id: 'memory',
        fields: [
            mode('vram', 'gpu-only highvram lowvram novram cpu'),
            number('reserve-vram', 0, 'any'),
            number('vram-headroom', 0, 'any'),
            mode('dynamic', 'enable-dynamic-vram disable-dynamic-vram'),
            text('cuda-device', '0,1'),
            number('default-device', 0),
            mode('malloc', 'cuda-malloc disable-cuda-malloc'),
            mode('offload', 'async-offload disable-async-offload'),
            mode('disk', 'fast-disk disable-fast-disk'),
            toggle('cpu-vae'),
            toggle('disable-smart-memory'),
            toggle('disable-pinned-memory'),
            toggle('disable-nvml-pressure'),
            toggle('force-non-blocking'),
        ],
    },
    {
        id: 'preview',
        fields: [
            choices('preview-method', 'auto none latent2rgb taesd'),
            number('preview-size', 1, 1, '512'),
            mode('cache', 'cache-ram cache-classic cache-lru cache-none high-ram'),
            toggle('force-output-rerun'),
        ],
    },
    {
        id: 'precision',
        fields: [
            mode('precisionMode', 'force-fp32 force-fp16'),
            mode('unet', 'fp32-unet fp64-unet bf16-unet fp16-unet fp8_e4m3fn-unet fp8_e5m2-unet fp8_e8m0fnu-unet'),
            mode('vae', 'fp16-vae fp32-vae bf16-vae'),
            mode('encoder', 'fp8_e4m3fn-text-enc fp8_e5m2-text-enc fp16-text-enc fp32-text-enc bf16-text-enc'),
            mode(
                'attention',
                'use-split-cross-attention use-quad-cross-attention use-pytorch-cross-attention use-sage-attention use-flash-attention use-ck-attention',
            ),
            mode('upcast', 'force-upcast-attention dont-upcast-attention'),
            mode('triton', 'enable-triton-backend disable-triton-backend'),
            toggle('disable-xformers'),
            toggle('fp16-intermediates'),
            toggle('force-channels-last'),
            toggle('supports-fp8-compute'),
            toggle('disable-cuda-graphs'),
            toggle('disable-comfy-compiler'),
            toggle('deterministic'),
        ],
    },
    {
        id: 'nodes',
        fields: [
            toggle('enable-manager'),
            mode('manager', 'disable-manager-ui enable-manager-legacy-ui'),
            toggle('enable-agent'),
            toggle('disable-all-custom-nodes'),
            text('disabled-nodes-config'),
            toggle('disable-partner-nodes'),
            toggle('offline'),
            toggle('disable-metadata'),
            mode('assets', 'enable-assets disable-assets'),
            toggle('enable-asset-hashing'),
        ],
    },
    {
        id: 'paths',
        fields: [
            text('base-directory'),
            text('models-directory'),
            text('input-directory'),
            text('output-directory'),
            text('temp-directory'),
            text('user-directory'),
            text('previews-directory'),
        ],
    },
    {
        id: 'server',
        fields: [
            number('max-upload-size', 1, 1, '100'),
            toggle('enable-compress-response-body'),
            toggle('multi-user'),
            text('front-end-version'),
            text('front-end-root'),
            choices('default-hashing-function', 'md5 sha1 sha256 sha512'),
            toggle('log-stdout'),
            toggle('dont-print-server'),
            toggle('disable-product-tips'),
            toggle('debug-hang'),
        ],
    },
];
