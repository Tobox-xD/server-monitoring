<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';

const state = ref(null);
const form = ref({
  enabled: true,
  ramThreshold: 85,
  diskThreshold: 85,
  checkIntervalSeconds: 60,
  cooldownMinutes: 30,
  notifyOnCrash: true,
  notifyOnRecovery: true,
  ignoredContainersText: '',
});

const busy = ref('');
const error = ref('');
const notice = ref('');

async function load() {
  try {
    const res = await api.getAlerts();
    state.value = res;
    form.value = {
      ...res.settings,
      ignoredContainersText: (res.settings.ignoredContainers || []).join(', '),
    };
    error.value = '';
  } catch (err) {
    error.value = err.message;
  }
}

async function save() {
  busy.value = 'save';
  error.value = '';
  notice.value = '';
  try {
    const res = await api.saveAlerts({
      enabled: form.value.enabled,
      ramThreshold: Number(form.value.ramThreshold),
      diskThreshold: Number(form.value.diskThreshold),
      checkIntervalSeconds: Number(form.value.checkIntervalSeconds),
      cooldownMinutes: Number(form.value.cooldownMinutes),
      notifyOnCrash: form.value.notifyOnCrash,
      notifyOnRecovery: form.value.notifyOnRecovery,
      ignoredContainers: form.value.ignoredContainersText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    state.value = res;
    notice.value = 'Alert settings saved.';
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = '';
  }
}

async function sendTest() {
  busy.value = 'test';
  error.value = '';
  notice.value = '';
  try {
    await api.testAlert();
    notice.value = 'Test alert sent to Telegram Notifier.';
    await load();
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = '';
  }
}

onMounted(load);
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Telegram Alerts</h2>
      <div class="btn-row">
        <button class="btn" :disabled="!!busy" @click="load">Refresh</button>
        <button class="btn" :disabled="!!busy" @click="sendTest">
          {{ busy === 'test' ? 'Sending...' : 'Send Test Alert' }}
        </button>
        <button class="btn primary" :disabled="!!busy" @click="save">
          {{ busy === 'save' ? 'Saving...' : 'Save Settings' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="notice" class="notice ok">{{ notice }}</div>

    <div class="two-col">
      <div class="card">
        <h3>Thresholds &amp; Behavior</h3>

        <label class="checkbox-row">
          <input type="checkbox" v-model="form.enabled" />
          Enable background monitoring &amp; Telegram alerts
        </label>

        <div class="two-col" style="gap: 10px">
          <div class="field">
            <label>RAM Alert Threshold (%)</label>
            <input type="number" v-model.number="form.ramThreshold" min="50" max="99" />
          </div>
          <div class="field">
            <label>Disk Alert Threshold (%)</label>
            <input type="number" v-model.number="form.diskThreshold" min="50" max="99" />
          </div>
        </div>

        <div class="two-col" style="gap: 10px">
          <div class="field">
            <label>Check Interval (seconds)</label>
            <input type="number" v-model.number="form.checkIntervalSeconds" min="15" max="3600" />
          </div>
          <div class="field">
            <label>Alert Cooldown (minutes)</label>
            <input type="number" v-model.number="form.cooldownMinutes" min="1" max="1440" />
          </div>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" v-model="form.notifyOnCrash" />
          Alert when a running container stops unexpectedly
        </label>

        <label class="checkbox-row">
          <input type="checkbox" v-model="form.notifyOnRecovery" />
          Send recovery message when metrics/containers return to normal
        </label>

        <div class="field">
          <label>Ignored Containers (comma-separated names)</label>
          <input
            type="text"
            v-model="form.ignoredContainersText"
            placeholder="e.g. one-off-backup, test-container"
          />
        </div>
      </div>

      <div class="card">
        <h3>Status</h3>
        <template v-if="state">
          <div class="metric-sub" style="margin-bottom: 10px">
            Notifier URL: <span class="mono">{{ state.notifierUrl }}</span><br />
            API Key: {{ state.apiKeyConfigured ? 'Configured' : 'Not set' }}<br />
            Watched running containers: {{ state.watchedRunningCount }}<br />
            Last check: {{ state.lastCheckAt ? new Date(state.lastCheckAt).toLocaleString() : 'Pending' }}
          </div>

          <h3>Active Alerts ({{ state.activeAlerts.length }})</h3>
          <div v-if="!state.activeAlerts.length" class="metric-sub" style="margin-bottom: 12px">
            All clear — no active alerts.
          </div>
          <div
            v-for="a in state.activeAlerts"
            :key="a.key"
            class="notice error"
            style="margin-bottom: 8px"
          >
            <strong>{{ a.title }}</strong>
          </div>

          <h3>Recent Events</h3>
          <div v-if="!state.history.length" class="metric-sub">No alert events yet.</div>
          <div v-else style="max-height: 240px; overflow: auto">
            <div
              v-for="(ev, idx) in state.history"
              :key="idx"
              style="padding: 6px 0; border-bottom: 1px solid var(--border); font-size: 12px"
            >
              <span class="badge" :class="ev.delivered ? 'ok' : 'danger'" style="margin-right: 6px">
                {{ ev.type }}
              </span>
              <strong>{{ ev.title }}</strong>
              <span style="color: var(--muted); margin-left: 6px">
                {{ new Date(ev.timestamp).toLocaleTimeString() }}
              </span>
              <div v-if="ev.error" style="color: #fca5a5">{{ ev.error }}</div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
