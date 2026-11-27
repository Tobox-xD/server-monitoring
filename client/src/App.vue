<script setup>
import { ref } from 'vue';
import OverviewView from './views/OverviewView.vue';
import ContainersView from './views/ContainersView.vue';
import StacksView from './views/StacksView.vue';
import NewServiceView from './views/NewServiceView.vue';
import CaddyView from './views/CaddyView.vue';
import AlertsView from './views/AlertsView.vue';

const tabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'containers', label: 'Containers' },
  { id: 'stacks', label: 'Stacks (/opt)' },
  { id: 'new-service', label: '+ New Service' },
  { id: 'caddy', label: 'Caddyfile' },
  { id: 'alerts', label: 'Alerts' },
];

const activeTab = ref('overview');

function openTab(tabId) {
  activeTab.value = tabId;
}
</script>

<template>
  <div class="layout">
    <header class="topbar">
      <div class="brand">
        Server Monitor
        <small>Netcup VPS · Tailscale</small>
      </div>
      <nav class="nav">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          :class="{ active: activeTab === tab.id }"
          @click="openTab(tab.id)"
        >
          {{ tab.label }}
        </button>
      </nav>
    </header>

    <main>
      <OverviewView v-if="activeTab === 'overview'" @navigate="openTab" />
      <ContainersView v-else-if="activeTab === 'containers'" />
      <StacksView v-else-if="activeTab === 'stacks'" />
      <NewServiceView v-else-if="activeTab === 'new-service'" @created="openTab('stacks')" />
      <CaddyView v-else-if="activeTab === 'caddy'" />
      <AlertsView v-else-if="activeTab === 'alerts'" />
    </main>
  </div>
</template>
