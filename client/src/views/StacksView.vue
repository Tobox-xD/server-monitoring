<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';

const stacks = ref([]);
const stacksRoot = ref('/opt');
const selectedName = ref('');
const composeFile = ref('');
const composeContent = ref('');
const envContent = ref('');
const loading = ref(true);
const busy = ref('');
const error = ref('');
const notice = ref('');
const output = ref('');

async function loadStacks() {
  loading.value = true;
  try {
    const res = await api.getStacks();
    stacksRoot.value = res.stacksRoot || '/opt';
    stacks.value = res.stacks || [];
    error.value = res.available ? '' : res.error || 'Stacks directory unavailable';

    if (!selectedName.value && stacks.value.length > 0) {
      await selectStack(stacks.value[0].name);
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function selectStack(name) {
  selectedName.value = name;
  notice.value = '';
  error.value = '';
  output.value = '';
  try {
    const files = await api.getStackFiles(name);
    composeFile.value = files.composeFile;
    composeContent.value = files.composeContent;
    envContent.value = files.envContent;
  } catch (err) {
    error.value = err.message;
  }
}

async function saveFiles() {
  if (!selectedName.value) return;
  busy.value = 'save';
  error.value = '';
  notice.value = '';
  try {
    await api.saveStackFiles(selectedName.value, {
      composeContent: composeContent.value,
      envContent: envContent.value,
    });
    notice.value = `Saved ${composeFile.value} and .env for ${selectedName.value}.`;
  } catch (err) {
    error.value = err.message;
  } finally {
    busy.value = '';
  }
}

async function runAction(action) {
  if (!selectedName.value) return;
  if (action === 'down' && !confirm(`Run "docker compose down" for ${selectedName.value}?`)) {
    return;
  }
  busy.value = action;
  error.value = '';
  notice.value = '';
  output.value = '';
  try {
    const res = await api.stackAction(selectedName.value, action);
    notice.value = `${action} succeeded for ${selectedName.value} (${res.durationMs}ms).`;
    output.value = [res.stdout, res.stderr].filter(Boolean).join('\n') || '(no output)';
    await loadStacks();
  } catch (err) {
    error.value = err.message;
    output.value = [err.data?.stdout, err.data?.stderr].filter(Boolean).join('\n');
  } finally {
    busy.value = '';
  }
}

onMounted(loadStacks);
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Compose Stacks ({{ stacksRoot }})</h2>
      <button class="btn" @click="loadStacks">Refresh</button>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="notice" class="notice ok">{{ notice }}</div>
    <div v-if="loading && !stacks.length" class="notice">Scanning stacks...</div>

    <div v-else class="split">
      <aside class="card" style="padding: 10px">
        <h3 style="padding: 4px 6px">Stacks ({{ stacks.length }})</h3>
        <div v-if="!stacks.length" style="color: var(--muted); padding: 8px; font-size: 13px">
          No Compose stacks found.
        </div>
        <button
          v-for="s in stacks"
          :key="s.name"
          class="stack-item"
          :class="{ active: s.name === selectedName }"
          @click="selectStack(s.name)"
        >
          <div style="display: flex; justify-content: space-between; align-items: center">
            <strong class="mono">{{ s.name }}</strong>
            <span class="badge" :class="s.runningCount > 0 ? 'running' : 'muted'">
              {{ s.runningCount }}/{{ s.containerCount }}
            </span>
          </div>
          <div style="font-size: 11px; color: var(--muted); margin-top: 2px">
            {{ s.composeFile }}
          </div>
        </button>
      </aside>

      <div class="card">
        <template v-if="selectedName">
          <div class="section-header" style="margin-bottom: 12px">
            <h2 class="mono">{{ selectedName }} / {{ composeFile }}</h2>
            <div class="btn-row">
              <button class="btn primary" :disabled="!!busy" @click="saveFiles">
                {{ busy === 'save' ? 'Saving...' : 'Save Files' }}
              </button>
              <button class="btn primary" :disabled="!!busy" @click="runAction('update')">
                {{ busy === 'update' ? 'Updating...' : 'Pull & Update' }}
              </button>
              <button class="btn" :disabled="!!busy" @click="runAction('up')">Up -d</button>
              <button class="btn" :disabled="!!busy" @click="runAction('pull')">Pull</button>
              <button class="btn danger" :disabled="!!busy" @click="runAction('down')">Down</button>
            </div>
          </div>

          <div class="field">
            <label>{{ composeFile }}</label>
            <textarea v-model="composeContent" class="code" rows="16" spellcheck="false" />
          </div>

          <div class="field">
            <label>.env (optional)</label>
            <textarea
              v-model="envContent"
              class="code"
              rows="5"
              placeholder="KEY=value"
              spellcheck="false"
            />
          </div>

          <pre v-if="output" class="console">{{ output }}</pre>
        </template>
        <div v-else style="color: var(--muted)">Select a stack on the left to inspect or edit.</div>
      </div>
    </div>
  </section>
</template>
