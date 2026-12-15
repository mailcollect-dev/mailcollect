<script setup lang="ts">
// Reusable AND/OR condition builder — the single editor used by per-user filters
// (settings) and admin visibility rules. Binds to the DraftGroup shape from
// #shared/utils/condition-builder; parents serialize with buildConditionGroup()
// which validates against the shared zod ConditionGroup.
import {
  FIELD_OPTIONS, OP_OPTIONS, emptyCondition,
  type DraftCondition, type DraftGroup,
} from '#shared/utils/condition-builder'

const props = defineProps<{
  modelValue: DraftGroup
  disabled?: boolean
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: DraftGroup): void }>()

const fieldItems = FIELD_OPTIONS.map(o => ({ value: o.value, label: o.label }))
const opItems = OP_OPTIONS.map(o => ({ value: o.value, label: o.label }))

function update(patch: Partial<DraftGroup>) {
  emit('update:modelValue', { ...props.modelValue, ...patch })
}

function updateCondition(index: number, patch: Partial<DraftCondition>) {
  const conditions = props.modelValue.conditions.map((c, i) => (i === index ? { ...c, ...patch } : c))
  update({ conditions })
}

function addCondition() {
  update({ conditions: [...props.modelValue.conditions, emptyCondition()] })
}

function removeCondition(index: number) {
  update({ conditions: props.modelValue.conditions.filter((_, i) => i !== index) })
}
</script>

<template>
  <div class="rounded-lg border border-default bg-elevated/20 p-3 space-y-3">
    <div class="flex flex-wrap items-center gap-2 text-sm">
      <span class="text-dimmed">Match</span>
      <div class="flex rounded-md border border-default overflow-hidden">
        <button
          class="px-3 py-1 text-sm"
          :class="modelValue.logic === 'ALL' ? 'bg-primary text-inverted font-medium' : 'text-muted hover:bg-elevated'"
          :disabled="disabled"
          @click="update({ logic: 'ALL' })"
        >ALL</button>
        <button
          class="px-3 py-1 text-sm border-l border-default"
          :class="modelValue.logic === 'ANY' ? 'bg-primary text-inverted font-medium' : 'text-muted hover:bg-elevated'"
          :disabled="disabled"
          @click="update({ logic: 'ANY' })"
        >ANY</button>
      </div>
      <span class="text-dimmed">of these conditions</span>
    </div>

    <div
      v-for="(c, i) in modelValue.conditions"
      :key="i"
      class="flex flex-col md:flex-row gap-2 md:items-center"
    >
      <USelectMenu
        :model-value="c.field"
        :items="fieldItems"
        value-key="value"
        label-key="label"
        size="sm"
        class="md:w-32"
        :disabled="disabled"
        @update:model-value="(v: string) => updateCondition(i, { field: v as DraftCondition['field'] })"
      />
      <UInput
        v-if="c.field === 'header'"
        :model-value="c.headerName"
        placeholder="Header name, e.g. X-Project-ID"
        size="sm"
        class="md:w-44"
        :disabled="disabled"
        @update:model-value="(v: string) => updateCondition(i, { headerName: v })"
      />
      <USelectMenu
        :model-value="c.op"
        :items="opItems"
        value-key="value"
        label-key="label"
        size="sm"
        class="md:w-40"
        :disabled="disabled"
        @update:model-value="(v: string) => updateCondition(i, { op: v as DraftCondition['op'] })"
      />
      <UInput
        :model-value="c.value"
        :placeholder="c.op === 'matches_regex' ? 'regex pattern' : 'value'"
        size="sm"
        class="flex-1"
        :disabled="disabled"
        @update:model-value="(v: string) => updateCondition(i, { value: v })"
      />
      <UButton
        icon="i-lucide-x"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Remove condition"
        :disabled="disabled || modelValue.conditions.length <= 1"
        @click="removeCondition(i)"
      />
    </div>

    <UButton
      icon="i-lucide-plus"
      size="xs"
      color="neutral"
      variant="outline"
      label="Add condition"
      :disabled="disabled || modelValue.conditions.length >= 20"
      @click="addCondition"
    />
  </div>
</template>
