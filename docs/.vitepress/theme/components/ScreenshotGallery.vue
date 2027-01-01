<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { withBase } from 'vitepress';

export interface ScreenshotItem {
  src: string;
  alt: string;
  caption: string;
  category: string;
}

defineProps<{
  items: ScreenshotItem[];
}>();

const selected = ref<ScreenshotItem | null>(null);

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') selected.value = null;
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <div>
    <div class="hqx-gallery-grid">
      <figure
        v-for="item in items"
        :key="item.src"
        class="hqx-shot-card"
        tabindex="0"
        @click="selected = item"
        @keydown.enter="selected = item"
      >
        <img :src="withBase(item.src)" :alt="item.alt" loading="lazy" />
        <figcaption class="hqx-shot-meta">
          <strong>{{ item.category }}</strong> — {{ item.caption }}
        </figcaption>
      </figure>
    </div>
    <div v-if="selected" class="hqx-lightbox" role="dialog" aria-modal="true" @click="selected = null">
      <img :src="withBase(selected.src)" :alt="selected.alt" @click.stop />
    </div>
  </div>
</template>
