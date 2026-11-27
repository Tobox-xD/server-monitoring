<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';

const filePath = ref('/opt/proxy/Caddyfile');
const content = ref('');
const available = ref(true);
const loading = ref(true);
const busy = ref('');
const error = ref('');
const notice = ref('');
const output = ref('');

async function load() {
  loading.value = true;
  try {
    const res = await api.getCaddy();
    filePath.value = res.path || '/opt/proxy/Caddyfile';
    available.value = res.available;
    content.value = res.content || '';
    error.value = res.available ? '' : res.error || 'Caddyfile not found';
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function saveAndReload() {
  busy.value = 'save';
  error.value = '';
  notice.value = '';
  output.value = '';
  try {
    const res = await api.saveCaddy({ content: content.value, validate: true, reload: true });
    notice.value = 'Caddyfile validated, saved, and reloaded with zero downtime.';
    output.value = [res.stdout, res.stderr].filter(Boolean).join('\n');
  } catch (err) {
    error.value = err.message;
    output.value = [err.data?.stdout, err.data?.stderr].filter(Boolean).join('\n');
    if (err.data?.rolledBack) {
      await load();
    }
  } finally {
    busy.value = '';
  }
}

async function runSimple(action) {
  busy.value = action;
  error.value = '';
  notice.value = '';
  output.value = '';
  try {
    const res = action === 'validate' ? await api.validateCaddy() : await api.reloadCaddy();
    notice.value = action === 'validate' ? 'Caddyfile syntax is valid.' : 'Caddy reloaded.';
    output.value = [res.stdout, res.stderr].filter(Boolean).join('\n');
  } catch (err) {
    error.value = err.message;
    output.value = [err.data?.stdout, err.data?.stderr].filter(Boolean).join('\n');
  } finally {
    busy.value = '';
  }
}

onMounted(load);
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Caddyfile (<span class="mono">{{ filePath }}</span>)</h2>
      <div class="btn-row">
        <button class="btn" :disabled="!!busy" @click="load">Refresh</button>
        <button class="btn" :disabled="!!busy" @click="runSimple('validate')">Validate</button>
        <button class="btn" :disabled="!!busy" @click="runSimple('reload')">Reload Caddy</button>
        <button class="btn primary" :disabled="!!busy || !available" @click="saveAndReload">
          {{ busy === 'save' ? 'Saving...' : 'Save, Validate & Reload' }}
        </button>
      </div>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="notice" class="notice ok">{{ notice }}</div>
    <div v-if="loading" class="notice">Loading Caddyfile...</div>

    <div v-else class="card">
      <div class="metric-sub" style="margin-bottom: 10px">
        Changes are validated with <code>caddy validate</code> before reloading. If validation fails, the previous Caddyfile is automatically restored.
      </div>
      <textarea v-model="content" class="code" rows="20" spellcheck="false" />
      <pre v-if="output" class="console">{{ output }}</pre>
    </div>
  </section>
</template>
