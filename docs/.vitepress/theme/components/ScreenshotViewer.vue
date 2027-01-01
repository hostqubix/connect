<script setup lang="ts">
import { withBase } from 'vitepress';

defineProps<{
  src: string;
  alt: string;
  caption?: string;
}>();
</script>

<template>
  <figure style="margin: 1rem 0;">
    <img :src="withBase(src)" :alt="alt" loading="lazy" style="border-radius: 8px; border: 1px solid var(--vp-c-divider); width: 100%;" />
    <figcaption v-if="caption" style="font-size: 0.82rem; color: var(--vp-c-text-2); margin-top: 0.4rem;">
      {{ caption }}
    </figcaption>
  </figure>
</template>
