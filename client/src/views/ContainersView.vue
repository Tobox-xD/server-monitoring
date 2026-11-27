<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { api, formatBytes } from '../api.js';

const containers = ref([]);
const dockerAvailable = ref(true);
const loading = ref(true);
const error = ref('');
const feedback = ref('');
const busyId = ref('');
const autoRefresh = ref(true);
const consoleOutput = ref('');

// Logs modal state
const logTarget = ref(null);
const logLines = ref(200);
const logContent = ref('');
const logLoading = ref(false);

let timer = null;

async function load() {
  try {
    const res = await api.getContainers(true);
    dockerAvailable.value = res.available;
    containers.value = res.containers || [];
    error.value = res.available ? '' : res.error || 'Docker daemon unavailable';
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function runAction(container, action) {
  if (action === 'update' && container.isSelf) {
    if (!confirm('Updating server-monitoring will briefly restart this dashboard. Continue?')) {
      return;
    }
  }
  if (action === 'stop' && container.isSelf) {
    if (!confirm('Stopping server-monitoring will disconnect this UI. Continue?')) {
      return;
    }
  }

  busyId.value = `${container.id}:${action}`;
  feedback.value = '';
  consoleOutput.value = '';
  error.value = '';

  try {
    const res = await api.containerAction(container.id, action);
    feedback.value = `${action} succeeded for ${container.name}`;
    if (res.stdout || res.stderr) {
      consoleOutput.value = [res.stdout, res.stderr].filter(Boolean).join('\n');
    }
    await load();
  } catch (err) {
    error.value = err.message;
    if (err.data?.stdout || err.data?.stderr) {
      consoleOutput.value = [err.data.stdout, err.data.stderr].filter(Boolean).join('\n');
    }
  } finally {
    busyId.value = '';
  }
}

async function openLogs(container) {
  logTarget.value = container;
  await fetchLogs();
}

async function fetchLogs() {
  if (!logTarget.value) return;
  logLoading.value = true;
  try {
    const res = await api.getContainerLogs(logTarget.value.id, logLines.value);
    logContent.value = res.logs || '(no logs)';
  } catch (err) {
    logContent.value = `Error loading logs: ${err.message}`;
  } finally {
    logLoading.value = false;
  }
}

function closeLogs() {
  logTarget.value = null;
  logContent.value = '';
}

onMounted(() => {
  load();
  timer = setInterval(() => {
    if (autoRefresh.value && !busyId.value) load();
  }, 5000);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Containers ({{ containers.length }})</h2>
      <div class="btn-row">
        <label class="checkbox-row" style="margin: 0">
          <input type="checkbox" v-model="autoRefresh" />
          Auto-refresh (5s)
        </label>
        <button class="btn" @click="load">Refresh</button>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="feedback" class="notice ok">{{ feedback }}</div>
    <pre v-if="consoleOutput" class="console">{{ consoleOutput }}</pre>

    <div v-if="loading && !containers.length" class="notice">Loading containers...</div>

    <div v-else class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>State</th>
            <th>CPU</th>
            <th>Memory</th>
            <th>Image / Stack</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="!containers.length">
            <td colspan="6" style="color: var(--muted); text-align: center; padding: 20px">
              {{ dockerAvailable ? 'No containers found.' : 'Docker daemon is not reachable.' }}
            </td>
          </tr>
          <tr v-for="c in containers" :key="c.fullId">
            <td>
              <div class="mono" style="font-weight: 600">{{ c.name }}</div>
              <div style="font-size: 11px; color: var(--muted)">{{ c.status }}</div>
            </td>
            <td>
              <span class="badge" :class="c.state">{{ c.state }}</span>
            </td>
            <td class="mono">
              {{ c.stats ? `${c.stats.cpuPercent}%` : '—' }}
            </td>
            <td class="mono">
              <template v-if="c.stats">
                {{ formatBytes(c.stats.memUsageBytes) }}
                <span style="color: var(--muted)">({{ c.stats.memPercent }}%)</span>
              </template>
              <template v-else>—</template>
            </td>
            <td>
              <div class="mono">{{ c.image }}</div>
              <div v-if="c.composeProject" style="font-size: 11px; color: var(--muted)">
                stack: {{ c.composeProject }}
              </div>
            </td>
            <td>
              <div class="btn-row">
                <button class="btn" @click="openLogs(c)">Logs</button>
                <button
                  v-if="c.state !== 'running'"
                  class="btn primary"
                  :disabled="!!busyId"
                  @click="runAction(c, 'start')"
                >
                  Start
                </button>
                <button
                  v-if="c.state === 'running'"
                  class="btn"
                  :disabled="!!busyId"
                  @click="runAction(c, 'restart')"
                >
                  Restart
                </button>
                <button
                  v-if="c.state === 'running'"
                  class="btn danger"
                  :disabled="!!busyId"
                  @click="runAction(c, 'stop')"
                >
                  Stop
                </button>
                <button
                  v-if="c.composeProject"
                  class="btn primary"
                  :disabled="!!busyId"
                  @click="runAction(c, 'update')"
                >
                  {{ busyId === `${c.id}:update` ? 'Updating...' : 'Update' }}
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="logTarget" class="modal-backdrop" @click.self="closeLogs">
      <div class="modal">
        <div class="section-header" style="margin-bottom: 10px">
          <h2>Logs: <span class="mono">{{ logTarget.name }}</span></h2>
          <div class="btn-row">
            <select v-model.number="logLines" style="width: auto" @change="fetchLogs">
              <option :value="100">Last 100</option>
              <option :value="200">Last 200</option>
              <option :value="500">Last 500</option>
              <option :value="1000">Last 1000</option>
            </select>
            <button class="btn" :disabled="logLoading" @click="fetchLogs">Refresh</button>
            <button class="btn" @click="closeLogs">Close</button>
          </div>
        </div>
        <pre class="console">{{ logLoading ? 'Loading logs...' : logContent }}</pre>
      </div>
    </div>
  </section>
</template>
