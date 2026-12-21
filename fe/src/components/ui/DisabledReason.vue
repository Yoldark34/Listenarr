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
<!-- A button that waits for something and says what. A disabled button takes no focus and shows no
     tooltip of its own, so its wrapper carries the reason: the tooltip, a tab stop named by it (the
     keyboard reaches it) and the button described by the same hidden text (screen readers read it).
     No reason: a plain wrapper. -->
<template>
  <span
    class="disabled-reason"
    :title="reason || title"
    :tabindex="reason ? 0 : undefined"
    :role="reason ? 'group' : undefined"
    :aria-labelledby="reason ? reasonId : undefined"
  >
    <slot :describedby="reason ? reasonId : undefined" />
    <span v-if="reason" :id="reasonId" class="visually-hidden">{{ reason }}</span>
  </span>
</template>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{
  // Why the button waits; nothing when it does not
  reason?: string | null
  // The tooltip when it does not wait (the button's own name)
  title?: string
}>()

const reasonId = `disabled-reason-${useId()}`
</script>
