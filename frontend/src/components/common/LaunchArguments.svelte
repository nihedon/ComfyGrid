<script lang="ts">
  import { tick } from 'svelte';
  import { ChevronRight, ExternalLink, Search, SlidersHorizontal } from '@lucide/svelte';
  import { t } from '@/i18n/i18n';
  import { type LaunchField, readField, setField, tokenizeArgs } from '@/utils/launch-args';
  import { launchGroups, lruSize } from '@/utils/launch-fields';

  let { args = $bindable() }: { args: string } = $props();
  let inputArea: HTMLDivElement;
  let expanded = $state(false);
  let activeOnly = $state(false);
  let opened = $state<Record<string, boolean>>({});
  let collapsed = $state<Record<string, boolean>>({});
  let search = $state('');
  let editing = $state('');
  const query = $derived(search.trim().toLowerCase());
  const filtering = $derived(Boolean(query) || activeOnly);
  const tokens = $derived(tokenizeArgs(args));
  const count = $derived(
    tokens?.filter((t) => t.value.startsWith('--') && t.value !== '--').length,
  );
  const groups = $derived(
    launchGroups
      .map((section) => ({
        ...section,
        fields: section.fields.filter((field) => {
          if (activeOnly && editing !== field.id && !readField(tokens ?? [], field).length)
            return false;
          if (!query) return true;
          return [
            $t('launch.' + section.id),
            $t('launch.' + field.id),
            ...field.flags,
            ...(field.values ?? []),
            ...(field.type === 'mode' ? field.flags.map((flag) => modeLabel(field, flag)) : []),
          ]
            .join(' ')
            .toLowerCase()
            .includes(query);
        }),
      }))
      .filter((section) => section.fields.length),
  );

  function change(field: LaunchField, value: string) {
    args = setField(args, field, value);
  }

  function modeLabel(field: LaunchField, flag: string) {
    const name = flag.slice(2);
    if (field.id === 'vram' || field.id === 'cache') return $t('launch.' + name);
    if (['dynamic', 'malloc', 'offload', 'disk', 'triton', 'assets', 'upcast'].includes(field.id)) {
      return $t(field.flags[0] === flag ? 'launch.on' : 'launch.off');
    }
    return name.replace(/^use-|-cross-attention$|-attention$|-unet$|-vae$|-text-enc$|^force-/g, '');
  }
</script>

<div class="mb-2" bind:this={inputArea}>
  <label for="profile-args" class="form-label small fw-medium">{$t('setup.args')}</label>
  <textarea
    id="profile-args"
    class="form-control font-monospace form-control-sm"
    rows="3"
    bind:value={args}
    spellcheck="false"></textarea>
</div>

<details
  ontoggle={async (e) => {
    const details = e.currentTarget;
    expanded = details.open;
    await tick();
    if (expanded) inputArea.scrollIntoView({ block: 'start' });
  }}
>
  <summary>
    <ChevronRight class="arrow" size={16} />
    <SlidersHorizontal size={16} />
    {$t('setup.args_assist')}
    {#if count}<span class="badge rounded-pill text-bg-secondary">{count}</span>{/if}
  </summary>
  {#if expanded}
    <div class="mb-2">
      <div class="form-text d-flex flex-wrap justify-content-between gap-1">
        <span>{$t('launch.help')}</span>
        <a
          href="https://docs.comfy.org/ja/development/comfyui-server/startup-flags"
          target="_blank"
          rel="noopener noreferrer">{$t('launch.docs')} <ExternalLink size={12} /></a
        >
      </div>
    </div>
    {#if !tokens}
      <div role="alert" class="alert alert-warning py-2 small">{$t('launch.bad')}</div>
    {:else}
      <div class="tools">
        <div class="search">
          <Search size={15} />
          <input
            class="form-control form-control-sm"
            type="search"
            placeholder={$t('launch.search')}
            aria-label={$t('launch.search')}
            bind:value={search}
            oninput={() => (collapsed = {})}
            onkeydown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
        </div>
        <label class="d-flex gap-2 align-items-center">
          <input
            type="checkbox"
            class="form-check-input mt-0"
            bind:checked={activeOnly}
            onchange={() => (collapsed = {})}
          />
          {$t('launch.active')}
        </label>
      </div>
      {#each groups as section (section.id)}
        {@const open = filtering ? !collapsed[section.id] : !!opened[section.id]}
        {@const configured = section.fields.filter(
          (field) => readField(tokens, field).length,
        ).length}
        <button
          type="button"
          class="category"
          aria-expanded={open}
          onclick={() => {
            if (filtering) collapsed[section.id] = open;
            else opened[section.id] = !open;
          }}
        >
          <ChevronRight class="arrow" size={16} />
          {$t('launch.' + section.id)}
          {#if configured}<span class="badge rounded-pill text-bg-secondary">{configured}</span
            >{/if}
        </button>
        {#if open}
          {#each section.fields as field (field.id)}
            {@const matches = readField(tokens, field)}
            {@const current = matches.at(-1)}
            {@const id = 'launch-' + field.id}
            {@const title = $t('launch.' + field.id)}
            <div class="setting">
              <label for={id}>
                {title}
                {#if current || field.type !== 'mode'}
                  <span class="flag" class:active={current}>{current?.flag ?? field.flags[0]}</span>
                {/if}
              </label>
              {#if field.type === 'switch'}
                <div class="form-check form-switch ms-auto mb-0">
                  <input
                    {id}
                    type="checkbox"
                    class="form-check-input"
                    role="switch"
                    checked={!!current}
                    onchange={(e) => change(field, e.currentTarget.checked ? field.flags[0] : '')}
                  />
                </div>
              {:else if field.type === 'mode' || field.type === 'value'}
                <select
                  {id}
                  class="form-select form-select-sm"
                  value={field.type === 'mode' ? (current?.flag ?? '') : (current?.value ?? '')}
                  onchange={(e) => change(field, e.currentTarget.value)}
                >
                  <option value=""
                    >{$t('launch.default')}{field.id === 'preview-method' ? ' (auto)' : ''}</option
                  >
                  {#if field.type === 'mode'}
                    {#each field.flags as flag (flag)}
                      <option value={flag} title={flag}>{modeLabel(field, flag)}</option>
                    {/each}
                  {:else}
                    {#each field.values ?? [] as value (value)}<option {value}>{value}</option
                      >{/each}
                  {/if}
                </select>
              {:else if field.type === 'number'}
                {@render numeric(field, id, current?.value)}
              {:else}
                <input
                  {id}
                  class="form-control form-control-sm"
                  placeholder={field.placeholder ?? $t('launch.default')}
                  type="text"
                  value={current?.value ?? ''}
                  onfocus={() => (editing = field.id)}
                  onblur={() => (editing = '')}
                  oninput={(e) => change(field, e.currentTarget.value)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                />
              {/if}
              {#if current?.flag === '--cache-lru'}
                <label for="launch-lru">{$t('launch.lru')}</label>
                {@render numeric(lruSize, 'launch-lru', current.value)}
              {/if}
              {#if matches.length > 1}<small class="text-warning-emphasis"
                  >{$t('launch.conflict')}</small
                >{/if}
              {#if current?.flag === '--lowvram'}<small class="text-body-secondary"
                  >{$t('launch.lowHint')}</small
                >{/if}
            </div>
          {/each}
        {/if}
      {:else}
        <p class="text-body-secondary small text-center my-4">{$t('launch.empty')}</p>
      {/each}
      <p class="form-text mt-3 mb-0">{$t('launch.version')}</p>
    {/if}
  {/if}
</details>

{#snippet numeric(field: LaunchField, id: string, value?: string)}
  <input
    {id}
    type="number"
    class="form-control form-control-sm"
    min={field.min}
    step={field.step}
    placeholder={field.placeholder ?? $t('launch.default')}
    value={value ?? ''}
    onkeydown={(e) => {
      if (e.key === 'Enter') e.preventDefault();
    }}
    oninput={(e) => {
      const input = e.currentTarget;
      if (input.validity.valid && (input.value || field !== lruSize)) change(field, input.value);
    }}
    onfocus={() => (editing = field.id)}
    onblur={(e) => {
      editing = '';
      e.currentTarget.value = value ?? '';
    }}
  />
{/snippet}

<style lang="scss">
  details {
    font-size: 14px;
    border-top: 1px solid var(--bs-border-color);
    scroll-margin-top: 12px;
  }
  .category {
    width: 100%;
    background: transparent;
    color: inherit;
    border: 0;
    border-bottom: 1px solid var(--bs-border-color);
  }
  .category:hover,
  .category[aria-expanded='true'] {
    background: var(--bs-tertiary-bg);
  }
  .category,
  summary {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 0;
    cursor: pointer;
    font-weight: 500;
  }
  summary:hover {
    color: var(--bs-primary-text-emphasis);
  }
  details[open] > summary :global(.arrow),
  .category[aria-expanded='true'] :global(.arrow) {
    transform: rotate(90deg);
  }
  .tools,
  .setting {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: center;
    gap: 8px 16px;
  }
  .tools {
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 10px;
    background: var(--bs-tertiary-bg);
    border-radius: 6px;
    margin-bottom: 4px;
  }
  .search {
    position: relative;
  }
  .search :global(svg) {
    position: absolute;
    top: 50%;
    left: 9px;
    transform: translateY(-50%);
    color: var(--bs-secondary-color);
  }
  .search input {
    padding-left: 30px;
  }
  .setting {
    padding: 10px 2px;
    border-bottom: 1px solid var(--bs-border-color-translucent);
  }
  .setting small {
    grid-column: 1/-1;
  }
  .flag {
    display: block;
    font: 12px/1.6 var(--bs-font-monospace);
    overflow-wrap: anywhere;
    color: var(--bs-secondary-color);
  }
  .flag.active {
    color: var(--bs-primary-text-emphasis);
  }
  .form-check-input {
    cursor: pointer;
  }
  @media (max-width: 820px) {
    .tools,
    .setting {
      grid-template-columns: minmax(0, 1fr);
    }
    .setting:has(.form-switch) {
      grid-template-columns: minmax(0, 1fr) auto;
    }
  }
</style>
