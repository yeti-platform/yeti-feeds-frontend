<template>
  <v-sheet class="ma-5" width="100%">
    <v-tabs v-model="activeTab" color="primary">
      <v-tab
        :value="typeDef.type"
        v-for="typeDef in displayedEntityTypes"
        @click="autoTab = false"
        :href="'#' + typeDef.type"
      >
        <v-icon size="x-large" start>{{ typeDef.icon }}</v-icon
        >{{ typeDef.name }} <v-chip class="ml-3" density="comfortable">{{ entityCount[typeDef.type] }}</v-chip>
      </v-tab>
    </v-tabs>
    <v-window v-model="activeTab">
      <v-window-item v-for="typeDef in entityTypes" :value="typeDef.type" v-bind:key="typeDef.type" eager>
        <object-list
          searchType="entities"
          :search-subtype="typeDef.type"
          :search-query="searchQuery"
          :search-trigger="searchTrigger"
          :headers="getFieldForType(typeDef.type)"
          :filter-aliases="getAliasesForType(typeDef.type)"
          :column-filter-specs="getColumnFiltersForType(typeDef.type)"
          @totalUpdated="countEntities(typeDef.type, $event)"
          @filtersChanged="setColumnFiltered(typeDef.type, $event)"
        />
      </v-window-item>
    </v-window>
  </v-sheet>

  <v-navigation-drawer permament location="right" width="400" ref="drawer">
    <v-list-item class="mt-4">
      <v-text-field
        v-model="searchQueryLocal"
        prepend-inner-icon="mdi-magnify"
        label="Search entities ↵"
        density="compact"
        class="mt-2"
        hint="e.g. created>=2024-01-01, family=miner, tags=malware"
        @click:prepend-inner="submitSearch"
        @keyup.enter="submitSearch"
      />
    </v-list-item>
    <v-list-item>
      <v-btn prepend-icon="mdi-plus">
        New Entity
        <v-menu activator="parent" v-model="newMenuOpen" eager>
          <v-list>
            <v-dialog v-for="typeDef in entityTypes" :width="editWidth" :fullscreen="fullScreenEdit">
              <template v-slot:activator="{ props }">
                <v-list-item v-bind="props" @click="newMenuOpen = false" :prepend-icon="typeDef.icon">
                  {{ typeDef.name }}
                </v-list-item>
              </template>
              <template v-slot:default="{ isActive }">
                <new-object
                  :object-type="typeDef.type"
                  @close="isActive.value = false"
                  @toggle-fullscreen="toggleNewObjectFullscreen"
                />
              </template>
            </v-dialog>
          </v-list>
        </v-menu>
      </v-btn>
    </v-list-item>
  </v-navigation-drawer>
</template>

<script setup lang="ts">
import NewObject from "@/components/NewObject.vue";
import ObjectList from "@/components/ObjectList.vue";
import { useTypeTabs } from "@/composables/useTypeTabs";
import { ENTITY_TYPES } from "@/definitions/entityDefinitions";
import { ref } from "vue";

const entityTypes = ENTITY_TYPES;

const newMenuOpen = ref(false);

const {
  counts: entityCount,
  activeTab,
  autoTab,
  fullScreenEdit,
  editWidth,
  displayedTypes: displayedEntityTypes,
  countObjects: countEntities,
  getFieldForType,
  getColumnFiltersForType,
  setColumnFiltered,
  getAliasesForType,
  toggleNewObjectFullscreen,
  searchQuery,
  searchQueryLocal,
  searchTrigger,
  submitSearch
} = useTypeTabs(entityTypes);
</script>
