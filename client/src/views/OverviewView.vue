<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { api, formatBytes, formatUptime } from '../api.js';

const emit = defineEmits(['navigate']);

const data = ref(null);
const loading = ref(true);
const error = ref('');
const autoRefresh = ref(true);
let timer = null;

function barClass(pct) {
  if (pct >= 85) return 'danger';
  if (pct >= 70) return 'warn';
  return '';
}

async function load() {
  try {
    data.value = await api.getOverview();
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  load();
  timer = setInterval(() => {
    if (autoRefresh.value) load();
  }, 5000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Host Overview</h2>
      <div class="btn-row">
        <label class="checkbox-row" style="margin: 0">
          <input type="checkbox" v-model="autoRefresh" />
          Auto-refresh (5s)
        </label>
        <button class="btn" @click="load">Refresh</button>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="loading && !data" class="notice">Loading host metrics...</div>

    <template v-if="data">
      <div class="grid">
        <div class="card">
          <h3>CPU</h3>
          <div class="metric-value">{{ data.host.cpu.percent }}%</div>
          <div class="metric-sub">
            {{ data.host.cpu.cores }} cores · Load: {{ data.host.cpu.loadAvg.join(', ') }}
          </div>
          <div class="bar">
            <div
              class="bar-fill"
              :class="barClass(data.host.cpu.percent)"
              :style="{ width: Math.min(100, data.host.cpu.percent) + '%' }"
            />
          </div>
        </div>

        <div class="card">
          <h3>RAM</h3>
          <div class="metric-value">{{ data.host.ram.percent }}%</div>
          <div class="metric-sub">
            {{ formatBytes(data.host.ram.usedBytes) }} / {{ formatBytes(data.host.ram.totalBytes) }}
          </div>
          <div class="bar">
            <div
              class="bar-fill"
              :class="barClass(data.host.ram.percent)"
              :style="{ width: Math.min(100, data.host.ram.percent) + '%' }"
            />
          </div>
        </div>

        <div class="card">
          <h3>Swap</h3>
          <div class="metric-value">{{ data.host.swap.percent }}%</div>
          <div class="metric-sub">
            {{ formatBytes(data.host.swap.usedBytes) }} / {{ formatBytes(data.host.swap.totalBytes) }}
          </div>
          <div class="bar">
            <div
              class="bar-fill"
              :class="barClass(data.host.swap.percent)"
              :style="{ width: Math.min(100, data.host.swap.percent) + '%' }"
            />
          </div>
        </div>

        <div class="card">
          <h3>Disk</h3>
          <div class="metric-value">{{ data.host.disk.percent }}%</div>
          <div class="metric-sub">
            {{ formatBytes(data.host.disk.usedBytes) }} / {{ formatBytes(data.host.disk.totalBytes) }}
          </div>
          <div class="bar">
            <div
              class="bar-fill"
              :class="barClass(data.host.disk.percent)"
              :style="{ width: Math.min(100, data.host.disk.percent) + '%' }"
            />
          </div>
        </div>
      </div>

      <div class="grid">
        <div class="card">
          <h3>Containers</h3>
          <div class="metric-value">
            {{ data.summary.containersRunning }} / {{ data.summary.containersTotal }}
          </div>
          <div class="metric-sub">
            <template v-if="data.summary.dockerAvailable">
              {{ data.summary.containersRunning }} running · {{ data.summary.containersStopped }} stopped
            </template>
            <template v-else>
              Docker unavailable ({{ data.summary.dockerError }})
            </template>
          </div>
          <div class="btn-row" style="margin-top: 10px">
            <button class="btn" @click="emit('navigate', 'containers')">Manage Containers</button>
          </div>
        </div>

        <div class="card">
          <h3>Compose Stacks</h3>
          <div class="metric-value">{{ data.summary.stacksTotal }}</div>
          <div class="metric-sub">
            {{ data.summary.stacksAvailable ? 'Discovered under /opt' : 'Stacks directory unavailable' }}
          </div>
          <div class="btn-row" style="margin-top: 10px">
            <button class="btn" @click="emit('navigate', 'stacks')">Open Stacks</button>
            <button class="btn primary" @click="emit('navigate', 'new-service')">+ New Service</button>
          </div>
        </div>

        <div class="card">
          <h3>System & Alerts</h3>
          <div class="metric-value">{{ formatUptime(data.host.uptimeSeconds) }}</div>
          <div class="metric-sub">
            Host: {{ data.host.hostname }} ({{ data.host.source }}) ·
            Alerts: {{ data.summary.alertsEnabled ? 'On' : 'Off' }}
            <span v-if="data.summary.activeAlertsCount > 0" class="badge danger" style="margin-left: 6px">
              {{ data.summary.activeAlertsCount }} active
            </span>
          </div>
          <div class="btn-row" style="margin-top: 10px">
            <button class="btn" @click="emit('navigate', 'caddy')">Edit Caddyfile</button>
            <button class="btn" @click="emit('navigate', 'alerts')">Alert Settings</button>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>
