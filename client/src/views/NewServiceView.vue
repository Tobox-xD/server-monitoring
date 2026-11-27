<script setup>
import { ref, computed, watch } from 'vue';
import { api } from '../api.js';

const emit = defineEmits(['created']);

const stackName = ref('');
const serviceName = ref('web');
const image = ref('ghcr.io/tobox-xd/');
const port = ref(80);
const isPublic = ref(true);
const domain = ref('');
const volumeTarget = ref('');
const envText = ref('');
const deployNow = ref(true);
const customYaml = ref(false);
const editableYaml = ref('');

const busy = ref(false);
const error = ref('');
const result = ref(null);

const generatedYaml = computed(() => {
  const name = stackName.value.trim() || 'new-app';
  const svc = serviceName.value.trim() || 'web';
  const img = image.value.trim() || 'ghcr.io/tobox-xd/new-app:latest';
  const hasEnv = envText.value.trim().length > 0;
  const lines = [
    'services:',
    `  ${svc}:`,
    `    image: ${img}`,
    '    restart: unless-stopped',
  ];

  if (port.value) {
    lines.push('    expose:', `      - "${port.value}"`);
  }
  if (hasEnv) {
    lines.push('    env_file:', '      - .env');
  }
  if (volumeTarget.value.trim()) {
    lines.push('    volumes:', `      - ./data:${volumeTarget.value.trim()}`);
  }

  if (isPublic.value) {
    lines.push(
      '    networks:',
      '      default:',
      '      proxy:',
      '        aliases:',
      `          - ${name}-${svc}`,
      '',
      'networks:',
      '  default:',
      '  proxy:',
      '    external: true'
    );
  } else {
    lines.push('    networks:', '      - default', '', 'networks:', '  default:');
  }

  return `${lines.join('\n')}\n`;
});

const caddyPreview = computed(() => {
  if (!isPublic.value || !domain.value.trim()) return '';
  const name = stackName.value.trim() || 'new-app';
  const svc = serviceName.value.trim() || 'web';
  return `${domain.value.trim().toLowerCase()} {\n    reverse_proxy ${name}-${svc}:${port.value || 80}\n}\n`;
});

watch(
  generatedYaml,
  (val) => {
    if (!customYaml.value) editableYaml.value = val;
  },
  { immediate: true }
);

async function deploy() {
  error.value = '';
  result.value = null;
  busy.value = true;

  try {
    const res = await api.createNewService({
      stackName: stackName.value.trim(),
      serviceName: serviceName.value.trim() || 'web',
      image: image.value.trim(),
      port: Number(port.value),
      isPublic: isPublic.value,
      domain: isPublic.value ? domain.value.trim() : '',
      volumeTarget: volumeTarget.value.trim(),
      envContent: envText.value,
      composeContent: customYaml.value ? editableYaml.value : undefined,
      deployNow: deployNow.value,
    });
    result.value = res;
  } catch (err) {
    error.value = err.message;
    result.value = err.data || null;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section>
    <div class="section-header">
      <h2>Deploy New Service</h2>
    </div>

    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="result?.ok" class="notice ok">
      Created <strong>/opt/{{ result.stackName }}</strong>
      <template v-if="result.caddyResult?.reloaded"> · Caddyfile updated &amp; reloaded</template>
      <template v-if="result.composeResult?.ok"> · Stack started</template>
      <button class="btn" style="margin-left: 10px" @click="emit('created')">View in Stacks</button>
    </div>

    <div class="two-col">
      <div class="card">
        <h3>Service Configuration</h3>

        <div class="field">
          <label>Stack Name (folder under /opt/)</label>
          <input type="text" v-model="stackName" placeholder="e.g. my-app" />
        </div>

        <div class="field">
          <label>Docker Image</label>
          <input type="text" v-model="image" placeholder="ghcr.io/tobox-xd/my-app:latest" />
        </div>

        <div class="two-col" style="gap: 10px">
          <div class="field">
            <label>Service Name</label>
            <input type="text" v-model="serviceName" placeholder="web" />
          </div>
          <div class="field">
            <label>Internal Container Port</label>
            <input type="number" v-model.number="port" min="1" max="65535" />
          </div>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" v-model="isPublic" />
          Expose publicly via Caddy reverse proxy
        </label>

        <div v-if="isPublic" class="field">
          <label>Domain (adds block to /opt/proxy/Caddyfile &amp; reloads Caddy)</label>
          <input type="text" v-model="domain" placeholder="myapp.tobox-dev.de" />
        </div>

        <div class="field">
          <label>Persistent Data Volume Target (optional — mounts ./data)</label>
          <input type="text" v-model="volumeTarget" placeholder="e.g. /app/data (leave blank for stateless)" />
        </div>

        <div class="field">
          <label>.env Variables (optional)</label>
          <textarea v-model="envText" class="code" rows="4" placeholder="KEY=value" spellcheck="false" />
        </div>

        <label class="checkbox-row">
          <input type="checkbox" v-model="deployNow" />
          Run <code class="mono">docker compose up -d</code> immediately
        </label>

        <div class="btn-row" style="margin-top: 14px">
          <button class="btn primary" :disabled="busy || !stackName.trim() || !image.trim()" @click="deploy">
            {{ busy ? 'Deploying...' : 'Create & Deploy Service' }}
          </button>
        </div>
      </div>

      <div class="card">
        <div class="section-header" style="margin-bottom: 8px">
          <h3>Generated docker-compose.yml</h3>
          <label class="checkbox-row" style="margin: 0; font-size: 12px">
            <input type="checkbox" v-model="customYaml" />
            Edit raw YAML
          </label>
        </div>

        <textarea
          v-model="editableYaml"
          class="code"
          rows="15"
          :readonly="!customYaml"
          spellcheck="false"
        />

        <template v-if="caddyPreview">
          <h3 style="margin-top: 14px">Caddyfile Block to Append</h3>
          <pre class="console" style="margin-top: 6px">{{ caddyPreview }}</pre>
        </template>

        <template v-if="result?.composeResult">
          <h3 style="margin-top: 14px">Deploy Output</h3>
          <pre class="console">{{ [result.composeResult.stdout, result.composeResult.stderr].filter(Boolean).join('\n') }}</pre>
        </template>
      </div>
    </div>
  </section>
</template>
