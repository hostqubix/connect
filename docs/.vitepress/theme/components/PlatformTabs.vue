<script setup lang="ts">
import { ref } from 'vue';

const tabs = ['Windows', 'macOS', 'Linux'] as const;
const active = ref<(typeof tabs)[number]>('macOS');

function onKeydown(event: KeyboardEvent, idx: number) {
  if (event.key === 'ArrowRight') {
    active.value = tabs[(idx + 1) % tabs.length]!;
  } else if (event.key === 'ArrowLeft') {
    active.value = tabs[(idx - 1 + tabs.length) % tabs.length]!;
  }
}
</script>

<template>
  <div class="hqx-tabs">
    <div class="hqx-tab-list" role="tablist" aria-label="Operating system">
      <button
        v-for="(tab, idx) in tabs"
        :key="tab"
        type="button"
        role="tab"
        :aria-selected="active === tab"
        :class="['hqx-tab-btn', { active: active === tab }]"
        @click="active = tab"
        @keydown="onKeydown($event, idx)"
      >
        {{ tab }}
      </button>
    </div>
    <div v-show="active === 'Windows'" role="tabpanel" class="hqx-tab-panel">
      <slot name="windows" />
    </div>
    <div v-show="active === 'macOS'" role="tabpanel" class="hqx-tab-panel">
      <slot name="macos" />
    </div>
    <div v-show="active === 'Linux'" role="tabpanel" class="hqx-tab-panel">
      <slot name="linux" />
    </div>
  </div>
</template>
