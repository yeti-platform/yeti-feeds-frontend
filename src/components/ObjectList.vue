<template>
  <v-sheet class="mt-2">
    <v-data-table-server
      v-model:page="page"
      :itemsLength="total"
      :items-per-page="perPage"
      :items-per-page-options="[
        { value: 10, title: '10' },
        { value: 25, title: '25' },
        { value: 50, title: '50' },
        { value: 100, title: '100' }
      ]"
      :headers="headers"
      density="compact"
      :items="items"
      @update:options="loadObjects"
      :item-value="item => item.id"
      hover
      :sort-by="sortBy"
      :search="columnFilterKey"
      :loading="loading"
      loading-text="Loading data..."
    >
      <!-- The default header content (VDataTableHeaders), plus the column's filter. -->
      <template
        v-for="(spec, key) in columnFilterSpecs"
        :key="key"
        v-slot:[`header.${key}`]="{ column, getSortIcon }"
      >
        <div class="v-data-table-header__content">
          <span class="column-title">{{ column.title }}</span>
          <v-icon v-if="column.sortable" class="v-data-table-header__sort-icon" :icon="getSortIcon(column)" />
          <column-filter
            :title="column.title ?? String(key)"
            :spec="spec"
            :model-value="columnFilters[key]"
            @update:model-value="setColumnFilter(String(key), $event)"
          />
        </div>
      </template>
      <template v-slot:item.name="{ item }">
        <span class="short-links">
          <v-tooltip activator="parent" location="top" :open-delay="200">{{ item.name }}</v-tooltip>
          <router-link :to="`/${searchType}/${item.id}`">{{ item.name }}</router-link>
        </span>
      </template>
      <template v-slot:item.tags="{ item }">
        <v-chip
          v-for="tag in item.tags"
          :color="tag.fresh ? 'blue ' : 'red'"
          :text="tag.name"
          class="mr-1"
          size="small"
        ></v-chip>
      </template>
      <template v-slot:item.relevant_tags="{ item }">
        <v-chip v-for="name in item.relevant_tags" :text="name" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.supported_os="{ item }">
        <v-chip v-for="name in item.supported_os" :text="name" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.dfiq_tags="{ item }">
        <v-chip v-for="name in item.dfiq_tags" :text="name" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.aliases="{ item }">
        <v-chip v-for="value in item.aliases" :text="value" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.threat_actor_types="{ item }">
        <v-chip v-for="value in item.threat_actor_types" :text="value" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.kill_chain_phases="{ item }">
        <v-chip v-for="value in item.kill_chain_phases" :text="value" class="mr-1" size="small">
          {{ value.split(":")[1] }}
        </v-chip>
      </template>
      <template v-slot:item.target_systems="{ item }">
        <v-chip v-for="value in item.target_systems" :text="value" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.parent_ids="{ item }">
        <v-chip v-for="value in item.parent_ids" :text="value" class="mr-1" size="small"></v-chip>
      </template>
      <template v-slot:item.created="{ item }">
        {{ moment(item.created).format("YYYY-MM-DD HH:mm:ss") }}
      </template>
      <template v-slot:item.modified="{ item }">
        {{ moment(item.modified).format("YYYY-MM-DD HH:mm:ss") }}
      </template>
      <template v-slot:item.last_seen="{ item }">
        {{ moment(item.last_seen).format("YYYY-MM-DD HH:mm:ss") }}
      </template>
      <template v-slot:item.first_seen="{ item }">
        {{ moment(item.first_seen).format("YYYY-MM-DD HH:mm:ss") }}
      </template>
    </v-data-table-server>
  </v-sheet>
</template>

<script setup lang="ts">
import moment from "moment";
import { computed, ref, watch } from "vue";

import ColumnFilter from "@/components/ColumnFilter.vue";
import * as objectsApi from "@/services/objects";
import type { LooseYetiObject } from "@/services/types";
import { buildColumnQuery } from "@/utils/columnFilters";
import type { ColumnFilterSpec, ColumnFilterValue } from "@/utils/columnFilters";

const props = withDefaults(
  defineProps<{
    searchQuery?: string;
    /** The endpoint segment to search: "entities" | "indicators" | "dfiq" | ... */
    searchType?: string;
    searchSubtype?: string;
    headers?: Array<Record<string, unknown>>;
    /** [alias, fieldType] pairs the backend widens the search with. */
    filterAliases?: Array<[string, string]>;
    checkable?: boolean;
    /**
     * Bump this (e.g. a counter) to force a reload with the current
     * searchQuery. Needed because re-submitting the *same* search text is a
     * no-op as far as Vue's reactivity is concerned -- nothing here would
     * otherwise notice and re-fetch.
     */
    searchTrigger?: number;
    /** The filter each filterable column offers, by column key. */
    columnFilterSpecs?: Record<string, ColumnFilterSpec>;
  }>(),
  {
    searchQuery: "",
    searchType: "entity",
    searchSubtype: "",
    headers: () => [
      { title: "Name", key: "name" },
      { title: "Tags", key: "tags" },
      { title: "Created on", key: "created", width: "200px" }
    ],
    filterAliases: () => [],
    checkable: false,
    searchTrigger: 0,
    columnFilterSpecs: () => ({})
  }
);

/** filtersChanged carries whether any column filter is active now. */
const emit = defineEmits<{ totalUpdated: [total: number]; filtersChanged: [active: boolean] }>();

interface SortItem {
  key: string;
  order?: boolean | "asc" | "desc";
}
interface TableOptions {
  page: number;
  itemsPerPage: number;
  sortBy: SortItem[];
}

const items = ref<LooseYetiObject[]>([]);
const page = ref(1);
const perPage = ref(20);
const total = ref(0);
const loading = ref(true);
const sortBy = ref<SortItem[]>([{ key: "name", order: "asc" }]);

const columnFilters = ref<Record<string, ColumnFilterValue | undefined>>({});
const columnQuery = computed(() => buildColumnQuery(props.columnFilterSpecs, columnFilters.value));
/**
 * Bound to the table's `search`: when it changes, Vuetify goes back to page 1 and
 * emits update:options with the table's own page size and sort, which reloads.
 */
const columnFilterKey = computed(() => JSON.stringify(columnQuery.value));

function setColumnFilter(key: string, value: ColumnFilterValue | undefined) {
  columnFilters.value = { ...columnFilters.value, [key]: value };
  emit("filtersChanged", Object.keys(columnQuery.value).length > 0);
}

/** Only the latest request may update the table; an older, slower one is ignored. */
let latestRequest = 0;

/**
 * Turns the free-text search box into a query object.
 * `key=a,b` becomes a list; a bare or quoted term searches `defaultKey`;
 * `created>=2024-01-01` becomes `{ created: ">2024-01-01" }`, the form the backend reads.
 */
function extractParamsFromSearchQuery(searchTerm: string, defaultKey: string): Record<string, string | string[]> {
  const pattern =
    /(?<key>\w+[<>~]?)=(?<keyed_terms>[^\s,]+(?:,[^\s,]+)*)|(?<isolated_term>[^"\s]+)|"(?<quoted_term>[^"]+)"/g;
  const result: Record<string, string | string[]> = {};
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(searchTerm)) !== null) {
    const groups = match.groups ?? {};
    const { key, keyed_terms: keyedTerms, isolated_term: isolatedTerm, quoted_term: quotedTerm } = groups;

    if (key && keyedTerms) {
      // A trailing < or > on the key ("created>=2024-01-01") is the natural way to
      // write a date comparison. The backend reads the operator from the first
      // character of the value instead, so move it there.
      if (key.endsWith("<") || key.endsWith(">")) {
        result[key.slice(0, -1)] = key.slice(-1) + keyedTerms;
        continue;
      }
      const isList = key.startsWith("in__") || key.endsWith("__in") || key === "tags" || keyedTerms.includes(",");
      result[key] = isList ? keyedTerms.split(",").map(term => term.trim()) : keyedTerms;
    }
    if (isolatedTerm) {
      result[defaultKey] = isolatedTerm;
    }
    if (quotedTerm) {
      result[defaultKey] = quotedTerm;
    }
  }
  return result;
}

async function loadObjects({ page: requestedPage, itemsPerPage, sortBy: requestedSort }: TableOptions) {
  const requestNumber = ++latestRequest;
  loading.value = true;
  const request: Record<string, unknown> = {
    page: requestedPage - 1,
    count: itemsPerPage === -1 ? 0 : itemsPerPage,
    // On the same key, a column filter wins over the search box.
    query: { ...extractParamsFromSearchQuery(props.searchQuery, "name"), ...columnQuery.value },
    filter_aliases: props.filterAliases,
    sorting: requestedSort.map(sort => [sort.key, sort.order === "asc"])
  };
  if (props.searchSubtype !== "") {
    request.type = props.searchSubtype;
  }

  try {
    const response = await objectsApi.searchByEndpoint(props.searchType, request);
    if (requestNumber !== latestRequest) {
      return;
    }
    items.value = response.items;
    if (response.total !== total.value) {
      total.value = response.total;
      emit("totalUpdated", total.value);
    }
  } finally {
    if (requestNumber === latestRequest) {
      loading.value = false;
    }
  }
}

watch(
  () => props.searchTrigger,
  () => {
    page.value = 1;
    loadObjects({ page: 1, itemsPerPage: perPage.value, sortBy: sortBy.value });
  }
);
</script>


<style>
/* With the filter buttons, titles fit on one line each from a 1600px wide window; on
   narrower ones they wrap rather than make the table scroll sideways. The limit is a
   little lower because a browser can count a 1600px window as a fraction less. */
@media (min-width: 1590px) {
  .column-title {
    white-space: nowrap;
  }
}

.short-links {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  display: block;
}

.fixed-table {
  table-layout: fixed;
}
</style>
