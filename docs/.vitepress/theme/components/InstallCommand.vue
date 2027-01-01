<script setup lang="ts">
import { ref } from 'vue';

const props = withDefaults(
  defineProps<{
    command?: string;
    label?: string;
  }>(),
  {
    command: 'npm install -g @hostqubix/connect',
    label: 'Install',
  },
);

const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(props.command);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1800);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <div class="hqx-install-box" role="region" :aria-label="label">
    <code>{{ command }}</code>
    <button type="button" class="hqx-copy-btn" @click="copy">
      {{ copied ? 'Copied' : 'Copy' }}
    </button>
  </div>
</template>
