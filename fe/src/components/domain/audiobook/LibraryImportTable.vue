<!--
  Listenarr - Audiobook Management System
  Copyright (C) 2024-2026 Listenarr Contributors

  This program is free software: you can redistribute it and/or modify
  it under the terms of the GNU Affero General Public License as published
  by the Free Software Foundation, either version 3 of the License, or
  (at your option) any later version.

  This program is distributed in the hope that it will be useful,
  but WITHOUT ANY WARRANTY; without even the implied warranty of
  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
  GNU Affero General Public License for more details.

  You should have received a copy of the GNU Affero General Public License
  along with this program. If not, see <https://www.gnu.org/licenses/>.
-->
<template>
  <!-- The results' toolbar (count, sort) and table, drawn from the columns the page holds -->
  <div class="table-toolbar">
    <div class="table-summary">
      <span class="summary-pill">{{ columns.sortedItems.length }} items</span>
      <span class="summary-text">
        Sorted by {{ columns.currentSortLabel }} ({{ columns.sortDirectionLabel }})
      </span>
    </div>

    <div class="mobile-sort-controls">
      <label class="mobile-sort-control">
        <span>Sort</span>
        <select
          :value="columns.sortKey"
          class="sort-select"
          @change="columns.chooseSort(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="option in columns.sortOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>

      <label class="mobile-sort-control">
        <span>Order</span>
        <select
          :value="columns.sortDirection"
          class="sort-select"
          @change="columns.chooseDirection(($event.target as HTMLSelectElement).value)"
        >
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </label>
    </div>
  </div>

  <div class="table-wrap">
    <table class="import-table" :style="{ minWidth: `${columns.tableMinWidth}px` }">
      <colgroup>
        <col class="col-check" />
        <col :style="{ width: `${columns.columnWidths.folder}px` }" />
        <col :style="{ width: `${columns.columnWidths.path}px` }" />
        <col :style="{ width: `${columns.columnWidths.format}px` }" />
        <col :style="{ width: `${columns.columnWidths.match}px` }" />
      </colgroup>

      <thead>
        <tr>
          <th class="col-check">
            <input
              type="checkbox"
              :checked="allMatchedSelected"
              :indeterminate="someSelected && !allMatchedSelected"
              @change="store.toggleSelectAll()"
              title="Select all matched"
            />
          </th>

          <th class="sortable-header" :aria-sort="columns.getAriaSort('folder')">
            <button type="button" class="sort-button" @click="columns.setSort('folder')">
              <span class="header-content">
                Book
                <component :is="columns.getSortIcon('folder')" class="sort-icon" />
              </span>
            </button>
            <span
              class="resize-handle"
              :class="{ active: columns.resizingColumn === 'folder' }"
              @pointerdown="columns.startResize('folder', $event)"
            />
          </th>

          <th class="sortable-header col-path" :aria-sort="columns.getAriaSort('path')">
            <button type="button" class="sort-button" @click="columns.setSort('path')">
              <span class="header-content">
                Path
                <component :is="columns.getSortIcon('path')" class="sort-icon" />
              </span>
            </button>
            <span
              class="resize-handle"
              :class="{ active: columns.resizingColumn === 'path' }"
              @pointerdown="columns.startResize('path', $event)"
            />
          </th>

          <th class="sortable-header col-format" :aria-sort="columns.getAriaSort('format')">
            <button type="button" class="sort-button" @click="columns.setSort('format')">
              <span class="header-content">
                Format
                <component :is="columns.getSortIcon('format')" class="sort-icon" />
              </span>
            </button>
            <span
              class="resize-handle"
              :class="{ active: columns.resizingColumn === 'format' }"
              @pointerdown="columns.startResize('format', $event)"
            />
          </th>

          <th class="sortable-header col-match" :aria-sort="columns.getAriaSort('match')">
            <button type="button" class="sort-button" @click="columns.setSort('match')">
              <span class="header-content">
                Match
                <component :is="columns.getSortIcon('match')" class="sort-icon" />
              </span>
            </button>
            <span
              class="resize-handle"
              :class="{ active: columns.resizingColumn === 'match' }"
              @pointerdown="columns.startResize('match', $event)"
            />
          </th>
        </tr>
      </thead>

      <tbody>
        <LibraryImportRow v-for="item in columns.sortedItems" :key="item.id" :item="item" />
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useLibraryImportStore } from '@/stores/libraryImport'
import LibraryImportRow from '@/components/domain/audiobook/LibraryImportRow.vue'
import type { LibraryImportColumns } from '@/composables/useLibraryImportColumns'

defineProps<{ columns: LibraryImportColumns }>()

const store = useLibraryImportStore()

const allMatchedSelected = computed(() => {
  const matched = store.itemList.filter((item) => item.selectedMatch)
  return matched.length > 0 && matched.every((item) => item.selected)
})

const someSelected = computed(() => store.selectedCount > 0)
</script>

<style scoped>
.table-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.9rem 1rem;
  border: 1px solid #252525;
  border-radius: 12px;
  background:
    radial-gradient(circle at top left, rgba(99, 102, 241, 0.12), transparent 42%),
    linear-gradient(180deg, rgba(28, 28, 28, 0.98) 0%, rgba(18, 18, 18, 0.98) 100%);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.18);
}

.table-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  color: #8f96a3;
  font-size: 0.82rem;
  min-width: 0;
}

.summary-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 4.5rem;
  padding: 0.35rem 0.65rem;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(99, 102, 241, 0.26), rgba(79, 70, 229, 0.12));
  border: 1px solid rgba(129, 140, 248, 0.34);
  color: #d7ddff;
  font-weight: 600;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
}

.summary-text {
  color: #7d8696;
  min-width: 0;
}

.mobile-sort-controls {
  display: none;
  align-items: end;
  gap: 0.75rem;
}

.mobile-sort-control {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}

.mobile-sort-control span {
  font-size: 0.68rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #7d8696;
}

.sort-select {
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  min-height: 2.5rem;
  background:
    linear-gradient(45deg, transparent 50%, #959db0 50%),
    linear-gradient(135deg, #959db0 50%, transparent 50%),
    linear-gradient(180deg, #212121 0%, #181818 100%);
  background-position:
    calc(100% - 1rem) calc(50% - 0.1rem),
    calc(100% - 0.7rem) calc(50% - 0.1rem),
    center;
  background-size:
    0.35rem 0.35rem,
    0.35rem 0.35rem,
    100% 100%;
  background-repeat: no-repeat;
  border: 1px solid #3b3b3b;
  border-radius: 8px;
  color: #ececec;
  padding: 0.55rem 2rem 0.55rem 0.7rem;
  font-size: 0.82rem;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.03);
}

.sort-select:focus-visible {
  outline: 2px solid rgba(99, 102, 241, 0.45);
  outline-offset: 1px;
}

.table-wrap {
  overflow: auto;
  border: 1px solid #2a2a2a;
  border-radius: 10px;
  background: linear-gradient(180deg, #171717 0%, #121212 100%);
  box-shadow: 0 16px 38px rgba(0, 0, 0, 0.2);
}

.import-table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 0.875rem;
}

.import-table thead tr {
  background: #1e1e1e;
}

.import-table th {
  position: relative;
  padding: 0;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #888;
  border-bottom: 1px solid #2a2a2a;
  white-space: nowrap;
}

.col-check {
  width: 2.75rem;
  text-align: center;
}

.sort-button {
  appearance: none;
  -webkit-appearance: none;
  display: block;
  width: 100%;
  margin: 0;
  padding: 0.7rem 0.75rem;
  border: 0 !important;
  border-radius: 0;
  background: transparent !important;
  box-shadow: none !important;
  color: inherit;
  font: inherit;
  text-transform: inherit;
  letter-spacing: inherit;
  text-align: left;
  cursor: pointer;
}

.sortable-header:hover {
  background: #242424;
}

.sortable-header[aria-sort='ascending'],
.sortable-header[aria-sort='descending'] {
  color: #d0d6e4;
  background: linear-gradient(180deg, rgba(99, 102, 241, 0.08), rgba(99, 102, 241, 0.02));
}

.sort-button:focus-visible {
  outline: 2px solid var(--brand-500, #6366f1);
  outline-offset: -2px;
}

.header-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}

.sort-icon {
  font-size: 0.85rem;
  opacity: 0.72;
  flex-shrink: 0;
}

.resize-handle {
  position: absolute;
  top: 0;
  right: 0;
  width: 12px;
  height: 100%;
  cursor: col-resize;
  z-index: 2;
}

.resize-handle::after {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 5px;
  width: 2px;
  border-radius: 999px;
  background: transparent;
  transition: background-color 0.15s ease;
}

.sortable-header:hover .resize-handle::after,
.resize-handle.active::after {
  background: rgba(255, 255, 255, 0.18);
}

.import-table th input[type='checkbox'] {
  width: 1rem;
  height: 1rem;
  cursor: pointer;
}

@media (max-width: 960px) {
  .table-toolbar {
    flex-wrap: wrap;
  }

  .table-summary {
    width: 100%;
    justify-content: space-between;
  }
}

@media (max-width: 720px) {
  .table-toolbar {
    flex-direction: column;
    align-items: stretch;
    gap: 0.75rem;
  }

  .table-summary {
    justify-content: space-between;
  }

  .mobile-sort-controls {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .table-wrap {
    overflow: visible;
    border: none;
    background: none;
  }

  .import-table,
  .import-table tbody,
  .import-table tr {
    display: block;
    width: 100%;
  }

  .import-table {
    min-width: 0 !important;
  }

  .import-table colgroup,
  .import-table thead {
    display: none;
  }

  .import-table tbody {
    display: grid;
    gap: 0.85rem;
  }
}

@media (max-width: 520px) {
  .mobile-sort-controls {
    grid-template-columns: 1fr;
  }

  .summary-pill {
    min-width: auto;
  }

  .table-summary {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.45rem;
  }
}
</style>
