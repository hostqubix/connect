<script setup lang="ts">
import commandsData from '../../generated/commands.json';

const props = defineProps<{
  group?: string;
}>();

const filtered = props.group
  ? commandsData.commands.filter((c: { group: string }) => c.group === props.group)
  : commandsData.commands;
</script>

<template>
  <table>
    <thead>
      <tr>
        <th>Command</th>
        <th>Syntax</th>
        <th>Permissions</th>
        <th>Description</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="cmd in filtered" :key="cmd.name">
        <td><code>connect {{ cmd.name }}</code></td>
        <td><code>{{ cmd.syntax }}</code></td>
        <td>{{ cmd.permissions }}</td>
        <td>{{ cmd.description }}</td>
      </tr>
    </tbody>
  </table>
</template>
