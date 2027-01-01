<script setup lang="ts">
import versions from '../../generated/versions.json';
</script>

<template>
  <span style="display:inline-flex;align-items:center;gap:0.35rem;font-size:0.82rem;border:1px solid var(--vp-c-divider);border-radius:999px;padding:0.15rem 0.65rem;">
    <strong>v{{ versions.current }}</strong>
    <span style="color:var(--vp-c-text-2);">stable</span>
  </span>
</template>
