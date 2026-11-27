import Docker from 'dockerode';

const INTENTIONAL_STOP_TTL_MS = 5 * 60 * 1000;

function round1(value) {
  return Math.round(value * 10) / 10;
}

export function demuxDockerLogs(buffer) {
  if (!Buffer.isBuffer(buffer)) return String(buffer || '');
  if (buffer.length < 8) return buffer.toString('utf8');

  // Detect Docker multiplexed stream header: [type(1..2), 0, 0, 0, size(uint32BE)]
  const firstType = buffer[0];
  const looksMultiplexed =
    (firstType === 1 || firstType === 2) &&
    buffer[1] === 0 &&
    buffer[2] === 0 &&
    buffer[3] === 0;

  if (!looksMultiplexed) {
    return buffer.toString('utf8');
  }

  const chunks = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const type = buffer[offset];
    const size = buffer.readUInt32BE(offset + 4);
    offset += 8;
    if ((type !== 1 && type !== 2 && type !== 0) || offset + size > buffer.length) {
      // Fallback if stream wasn't actually multiplexed
      return buffer.toString('utf8');
    }
    chunks.push(buffer.subarray(offset, offset + size).toString('utf8'));
    offset += size;
  }
  return chunks.join('');
}

function parseStats(raw) {
  if (!raw) return null;
  const cpuDelta =
    (raw.cpu_stats?.cpu_usage?.total_usage || 0) -
    (raw.precpu_stats?.cpu_usage?.total_usage || 0);
  const systemDelta =
    (raw.cpu_stats?.system_cpu_usage || 0) -
    (raw.precpu_stats?.system_cpu_usage || 0);
  const onlineCpus =
    raw.cpu_stats?.online_cpus ||
    raw.cpu_stats?.cpu_usage?.percpu_usage?.length ||
    1;
  const cpuPercent =
    systemDelta > 0 && cpuDelta > 0 ? round1((cpuDelta / systemDelta) * onlineCpus * 100) : 0;

  const memStats = raw.memory_stats || {};
  const cache = memStats.stats?.inactive_file ?? memStats.stats?.cache ?? 0;
  const memUsageBytes = Math.max(0, (memStats.usage || 0) - cache);
  const memLimitBytes = memStats.limit || 0;
  const memPercent = memLimitBytes > 0 ? round1((memUsageBytes / memLimitBytes) * 100) : 0;

  let netRxBytes = 0;
  let netTxBytes = 0;
  for (const iface of Object.values(raw.networks || {})) {
    netRxBytes += iface.rx_bytes || 0;
    netTxBytes += iface.tx_bytes || 0;
  }

  return { cpuPercent, memUsageBytes, memLimitBytes, memPercent, netRxBytes, netTxBytes };
}

function formatPorts(ports = []) {
  const seen = new Set();
  const formatted = [];
  for (const p of ports) {
    const entry = p.PublicPort
      ? `${p.IP || '0.0.0.0'}:${p.PublicPort}->${p.PrivatePort}/${p.Type}`
      : `${p.PrivatePort}/${p.Type}`;
    if (!seen.has(entry)) {
      seen.add(entry);
      formatted.push(entry);
    }
  }
  return formatted;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Stats timeout')), ms)),
  ]);
}

export function createDockerService({ socketPath = '/var/run/docker.sock', selfContainerName = 'server-monitoring' } = {}) {
  const resolvedSocket =
    process.platform === 'win32' && socketPath.startsWith('/')
      ? '//./pipe/docker_engine'
      : socketPath;

  const docker = new Docker({ socketPath: resolvedSocket });
  const intentionalStops = new Map();

  function markIntentionalStop(containerName) {
    if (!containerName) return;
    const clean = containerName.replace(/^\//, '');
    intentionalStops.set(clean, Date.now());
  }

  function isIntentionalStop(containerName, now = Date.now()) {
    if (!containerName) return false;
    const clean = containerName.replace(/^\//, '');
    const ts = intentionalStops.get(clean);
    if (!ts) return false;
    if (now - ts > INTENTIONAL_STOP_TTL_MS) {
      intentionalStops.delete(clean);
      return false;
    }
    return true;
  }

  async function listContainers({ includeStats = true } = {}) {
    try {
      const rawContainers = await docker.listContainers({ all: true });
      const items = await Promise.all(
        rawContainers.map(async (c) => {
          const name = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
          const labels = c.Labels || {};
          const isSelf = name === selfContainerName;
          let stats = null;

          if (includeStats && c.State === 'running') {
            try {
              const rawStats = await withTimeout(
                docker.getContainer(c.Id).stats({ stream: false }),
                3500
              );
              stats = parseStats(rawStats);
            } catch {
              stats = null;
            }
          }

          return {
            id: c.Id.slice(0, 12),
            fullId: c.Id,
            name,
            image: c.Image,
            state: c.State,
            status: c.Status,
            created: c.Created,
            ports: formatPorts(c.Ports),
            networks: Object.keys(c.NetworkSettings?.Networks || {}),
            composeProject: labels['com.docker.compose.project'] || null,
            composeService: labels['com.docker.compose.service'] || null,
            composeWorkingDir: labels['com.docker.compose.project.working_dir'] || null,
            isSelf,
            stats,
          };
        })
      );

      items.sort((a, b) => a.name.localeCompare(b.name));
      return { available: true, containers: items, error: null };
    } catch (err) {
      return {
        available: false,
        containers: [],
        error: err.message || 'Docker daemon unavailable',
      };
    }
  }

  async function getContainerLogs(id, tail = 200) {
    const safeTail = Math.max(10, Math.min(2000, Number(tail) || 200));
    const container = docker.getContainer(id);
    const buffer = await container.logs({
      stdout: true,
      stderr: true,
      tail: safeTail,
      timestamps: true,
    });
    return demuxDockerLogs(buffer);
  }

  async function runContainerAction(id, action) {
    const container = docker.getContainer(id);
    const info = await container.inspect();
    const name = (info.Name || id).replace(/^\//, '');

    if (action === 'stop' || action === 'restart') {
      markIntentionalStop(name);
    }

    if (action === 'start') {
      await container.start();
    } else if (action === 'stop') {
      await container.stop({ t: 10 });
    } else if (action === 'restart') {
      await container.restart({ t: 10 });
    } else {
      throw new Error(`Unsupported container action: ${action}`);
    }

    return { ok: true, id, name, action };
  }

  async function markStackContainersIntentional(stackName) {
    const { available, containers } = await listContainers({ includeStats: false });
    if (!available) return;
    for (const c of containers) {
      if (
        c.composeProject === stackName ||
        (c.composeWorkingDir && c.composeWorkingDir.endsWith(`/${stackName}`))
      ) {
        markIntentionalStop(c.name);
      }
    }
  }

  return {
    listContainers,
    getContainerLogs,
    runContainerAction,
    markIntentionalStop,
    markStackContainersIntentional,
    isIntentionalStop,
  };
}
