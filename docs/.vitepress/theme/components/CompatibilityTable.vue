<script setup lang="ts">
import platforms from '../../generated/platforms.json';
</script>

<template>
  <table>
    <thead>
      <tr>
        <th>OS</th>
        <th>Architecture</th>
        <th>User Service</th>
        <th>System Service</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="p in platforms.platforms" :key="p.os">
        <td><strong>{{ p.os }}</strong></td>
        <td>{{ p.arch }}</td>
        <td>{{ p.serviceUser }}</td>
        <td>{{ p.serviceSystem }}</td>
        <td>{{ p.status }}</td>
      </tr>
    </tbody>
  </table>
</template>
