async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const err = new Error(data.error || data.stderr || `Request failed (${res.status})`);
    err.data = data;
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  getOverview: () => request('/api/overview'),
  getContainers: (stats = true) => request(`/api/containers?stats=${stats}`),
  getContainerLogs: (id, tail = 200) =>
    request(`/api/containers/${encodeURIComponent(id)}/logs?tail=${tail}`),
  containerAction: (id, action) =>
    request(`/api/containers/${encodeURIComponent(id)}/${action}`, { method: 'POST' }),

  getStacks: () => request('/api/stacks'),
  getStackFiles: (name) => request(`/api/stacks/${encodeURIComponent(name)}/files`),
  saveStackFiles: (name, payload) =>
    request(`/api/stacks/${encodeURIComponent(name)}/files`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  stackAction: (name, action) =>
    request(`/api/stacks/${encodeURIComponent(name)}/${action}`, { method: 'POST' }),
  createNewService: (payload) =>
    request('/api/stacks/new', { method: 'POST', body: JSON.stringify(payload) }),

  getCaddy: () => request('/api/caddy'),
  saveCaddy: (payload) =>
    request('/api/caddy', { method: 'PUT', body: JSON.stringify(payload) }),
  validateCaddy: () => request('/api/caddy/validate', { method: 'POST' }),
  reloadCaddy: () => request('/api/caddy/reload', { method: 'POST' }),

  getAlerts: () => request('/api/alerts'),
  saveAlerts: (payload) =>
    request('/api/alerts', { method: 'PUT', body: JSON.stringify(payload) }),
  testAlert: () => request('/api/alerts/test', { method: 'POST' }),
};

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** i;
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

export function formatUptime(seconds) {
  if (!seconds || seconds < 0) return '0m';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  parts.push(`${mins}m`);
  return parts.join(' ');
}
