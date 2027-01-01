<script setup lang="ts">
import versions from '../../generated/versions.json';
</script>

<template>
  <div>
    <p>Current documented version: <strong>v{{ versions.current }}</strong></p>
    <ul>
      <li v-for="v in versions.versions" :key="v.version">
        <a :href="v.link">{{ v.label }}</a>
      </li>
    </ul>
  </div>
</template>
