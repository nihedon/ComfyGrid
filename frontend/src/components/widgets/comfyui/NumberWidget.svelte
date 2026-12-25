<script lang="ts">
  import { t } from '@/i18n/i18n';
  import type { ComfyGridWidget } from '@/states/model-state.svelte';
  import { isScrubbableNumber, scrubbableNumber } from './features/scrubbable-number';

  type NumberWidget = ComfyGridWidget<
    number,
    {
      min: number;
      max: number;
      step: number;
      step2: number;
      precision?: number;
    }
  >;

  let { widget }: { widget: NumberWidget } = $props();
  let input = $state<HTMLInputElement>();

  const displayValue = $derived.by(() => {
    const value = widget.value;
    if (!Number.isFinite(value)) return String(value ?? '');
    const precision = widget.options?.precision;
    if (typeof precision === 'number' && Number.isInteger(precision) && precision >= 0 && precision <= 100) {
      return value.toFixed(precision);
    }
    if (Number.isInteger(value)) return String(value);
    const rounded = Number(value.toPrecision(15));
    return String(Math.abs(value - rounded) <= 2 * Number.EPSILON * Math.abs(value) ? rounded : value);
  });

  $effect(() => {
    const value = displayValue;
    if (input && input !== document.activeElement) input.value = value;
  });

  const scrubSettings = $derived({
    value: widget.value,
    min: widget.options?.min,
    max: widget.options?.max,
    step: widget.options?.step2 ?? widget.options?.step,
    readonly: widget.readonly,
  });

  const progress = $derived.by(() => {
    const { value, min, max } = scrubSettings;
    if (
      !Number.isFinite(value) ||
      typeof min !== 'number' ||
      typeof max !== 'number' ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      max <= min ||
      !Number.isFinite(max - min)
    )
      return null;
    return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  });

  const minAndMaxAttr = $derived.by(() => {
    let minAndMaxAttr: { min?: number; max?: number } = {};
    if (widget?.options?.min >= -Number.MAX_SAFE_INTEGER) {
      const step = widget?.options?.step2 ?? widget?.options?.step ?? 1;
      if (widget.options.min % step !== 0) {
        if (widget.options.min > 0) {
          minAndMaxAttr['min'] = 0;
        }
      } else {
        minAndMaxAttr['min'] = widget.options.min;
      }
    }
    if (widget?.options?.max <= Number.MAX_SAFE_INTEGER) {
      minAndMaxAttr['max'] = widget.options.max;
    }
    return minAndMaxAttr;
  });

  function handleInput(e: Event) {
    let floatValue = parseFloat((e.target as HTMLInputElement).value);
    if (isNaN(floatValue)) {
      return;
    }
    if (floatValue < widget.options.min) {
      widget.value = widget.options.min;
      return;
    }
    const step = widget?.options?.step2 ?? widget?.options?.step ?? 1;
    if (widget.options.min != 0 && widget.options.min % step !== 0) {
      if (floatValue < widget.options.min) {
        widget.value = widget.options.min;
        return;
      } else {
        let correctedValue = Math.round(floatValue / step) * step;
        widget.value = parseFloat(correctedValue.toFixed(6));
        return;
      }
    }
    widget.value = floatValue;
  }

  function handleChange() {
    widget.updateValue();
  }
</script>

<div title={widget.tooltip ?? ''} data-id={widget.id} data-name={widget.name}>
  <label class="col-4 p-0 flex-nowrap text-truncate" for={widget.id}>
    {$t(`comfyui.widget.${widget.name}`, {}, widget.label) ?? widget.name}
  </label>
  <div class="col-8 p-0">
    <input
      id={widget.id}
      class="form-control"
      class:scrubbable={isScrubbableNumber(scrubSettings)}
      class:has-progress={progress !== null}
      style:--number-progress={progress === null ? undefined : `${progress}%`}
      type="number"
      bind:this={input}
      readonly={widget.readonly}
      use:scrubbableNumber={{
        getSettings: () => scrubSettings,
        onPreview: (value) => (widget.value = value),
        onCommit: () => widget.updateValue(),
      }}
      {...minAndMaxAttr}
      step={widget?.options?.step2 ?? widget?.options?.step ?? undefined}
      onchange={handleChange}
      oninput={handleInput}
      onblur={(e) => (e.currentTarget.value = displayValue)}
    />
  </div>
</div>

<style>
  input.has-progress {
    background-image: linear-gradient(
      rgba(var(--bs-primary-rgb, 13, 110, 253), 0.2),
      rgba(var(--bs-primary-rgb, 13, 110, 253), 0.2)
    );
    background-size: var(--number-progress) 100%;
    background-repeat: no-repeat;
    background-clip: padding-box;
  }

  input.scrubbable:not(:focus) {
    cursor: crosshair;
  }
</style>
