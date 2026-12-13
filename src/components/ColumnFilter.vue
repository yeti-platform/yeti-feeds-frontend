<template>
  <v-menu :close-on-content-click="false" location="bottom start">
    <template v-slot:activator="{ props: menuProps }">
      <!--
        The header cell sorts on click and on Enter, so neither may reach it from here.
        Other keys pass, so Escape still reaches the menu and closes it.
      -->
      <v-btn
        v-bind="menuProps"
        :icon="active ? 'mdi-filter' : 'mdi-filter-outline'"
        :aria-label="active ? `Filter ${title} (filtered)` : `Filter ${title}`"
        :color="active ? 'primary' : 'grey'"
        variant="text"
        size="x-small"
        density="comfortable"
        class="ms-1"
        @click.stop
        @keydown.enter.stop
      />
    </template>
    <!-- The app's cards are flat (elevation 0); this one sits over the table. -->
    <v-card min-width="260" class="pa-3" elevation="8">
      <v-text-field
        v-if="spec.kind === 'name' || spec.kind === 'text'"
        v-model="draftText"
        :label="`${title} contains`"
        density="compact"
        hide-details
        autofocus
        @update:model-value="emitTextDebounced"
        @keydown.enter="emitTextDebounced.flush()"
      />
      <template v-else-if="spec.kind === 'tags'">
        <v-radio-group
          v-model="draftMatch"
          inline
          density="compact"
          hide-details
          class="mb-3"
          @update:model-value="onMatchChange"
        >
          <v-radio label="Any of" value="any" class="me-4" />
          <v-radio label="All of" value="all" />
        </v-radio-group>
        <v-combobox
          v-model="draftList"
          :label="`${title} contains`"
          :delimiters="[',']"
          multiple
          chips
          closable-chips
          density="compact"
          hint="Part of a tag, or &quot;rat&quot; for the whole tag"
          persistent-hint
          autofocus
          @update:model-value="onTagsChange"
        />
      </template>
      <v-select
        v-else-if="spec.kind === 'choices'"
        v-model="draftList"
        :items="spec.choices ?? []"
        :label="`${title}: any of`"
        multiple
        chips
        density="compact"
        hide-details
        @update:model-value="onListChange"
      />
      <div v-else-if="spec.kind === 'date'" class="d-flex ga-2">
        <v-select
          v-model="draftBound"
          :items="DATE_BOUNDS"
          :label="title"
          density="compact"
          hide-details
          @update:model-value="onBoundChange"
        />
        <v-text-field
          v-model="draftDate"
          type="date"
          :label="`${title} date`"
          density="compact"
          hide-details
          @update:model-value="onDateChange"
        />
      </div>
      <v-card-actions class="pa-0 pt-2">
        <v-spacer />
        <v-btn size="small" variant="text" @click="clear">Clear</v-btn>
      </v-card-actions>
    </v-card>
  </v-menu>
</template>

<script setup lang="ts">
import _ from "lodash";
import { computed, onBeforeUnmount, ref, watch } from "vue";

import { isActiveFilter, isDateFilter, isTagFilter } from "@/utils/columnFilters";
import type { ColumnFilterSpec, ColumnFilterValue, DateFilter, TagFilter } from "@/utils/columnFilters";

/** The backend compares a date one way only: ">d" is on or after, "<d" on or before. */
const DATE_BOUNDS: Array<{ title: string; value: DateFilter["bound"] }> = [
  { title: "On or after", value: "after" },
  { title: "Before", value: "before" }
];

const props = defineProps<{
  title: string;
  spec: ColumnFilterSpec;
  modelValue?: ColumnFilterValue;
}>();

const emit = defineEmits<{ "update:modelValue": [value: ColumnFilterValue | undefined] }>();

const active = computed(() => isActiveFilter(props.modelValue));

// What the popup shows; the parent holds the applied value.
const draftText = ref("");
const draftList = ref<string[]>([]);
const draftMatch = ref<TagFilter["match"]>("any");
const draftBound = ref<DateFilter["bound"]>("after");
const draftDate = ref("");

function showValue(value: ColumnFilterValue | undefined) {
  draftText.value = typeof value === "string" ? value : "";
  draftList.value = isTagFilter(value) ? [...value.terms] : Array.isArray(value) ? [...value] : [];
  if (isTagFilter(value)) {
    draftMatch.value = value.match;
  }
  // Clearing the date empties the filter but keeps the bound the user picked.
  if (isDateFilter(value)) {
    draftBound.value = value.bound;
  }
  draftDate.value = isDateFilter(value) ? value.date : "";
}

showValue(props.modelValue);
watch(() => props.modelValue, showValue);

/** Text applies once typing pauses; Enter applies it at once. */
const emitTextDebounced = _.debounce(() => emit("update:modelValue", draftText.value), 400);

/** Choices, tags and their any/all switch apply on every change. */
function onListChange(value: string[]) {
  emit("update:modelValue", [...value]);
}

function onTagsChange(terms: string[]) {
  emit("update:modelValue", { match: draftMatch.value, terms: [...terms] });
}

function onMatchChange(match: TagFilter["match"] | null) {
  emit("update:modelValue", { match: match ?? "any", terms: [...draftList.value] });
}

/** A date filter applies once it has a date, and goes away when the date is cleared. */
function emitDate(bound: DateFilter["bound"], date: string) {
  emit("update:modelValue", date ? { bound, date } : undefined);
}

function onBoundChange(bound: DateFilter["bound"]) {
  emitDate(bound, draftDate.value);
}

function onDateChange(date: string) {
  emitDate(draftBound.value, date);
}

function clear() {
  emitTextDebounced.cancel();
  showValue(undefined);
  draftBound.value = "after";
  draftMatch.value = "any";
  emit("update:modelValue", undefined);
}

onBeforeUnmount(() => emitTextDebounced.cancel());
</script>
