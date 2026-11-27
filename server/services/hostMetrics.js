import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

let prevProcCpu = null;
let prevOsCpu = null;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function parseProcStat(content) {
  const firstLine = content.split('\n')[0] || '';
  const parts = firstLine.trim().split(/\s+/).slice(1).map(Number);
  if (parts.length < 4 || parts.some(Number.isNaN)) return null;
  const idle = (parts[3] || 0) + (parts[4] || 0);
  const total = parts.reduce((sum, v) => sum + v, 0);
  return { idle, total };
}

function parseProcMeminfo(content) {
  const map = {};
  for (const line of content.split('\n')) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)/.exec(line);
    if (match) {
      map[match[1]] = Number(match[2]) * 1024;
    }
  }
  const ramTotal = map.MemTotal || 0;
  const ramAvailable =
    map.MemAvailable ??
    (map.MemFree || 0) + (map.Buffers || 0) + (map.Cached || 0);
  const ramUsed = Math.max(0, ramTotal - ramAvailable);
  const swapTotal = map.SwapTotal || 0;
  const swapFree = map.SwapFree || 0;
  const swapUsed = Math.max(0, swapTotal - swapFree);

  return {
    ram: {
      totalBytes: ramTotal,
      usedBytes: ramUsed,
      availableBytes: ramAvailable,
      percent: ramTotal > 0 ? round1((ramUsed / ramTotal) * 100) : 0,
    },
    swap: {
      totalBytes: swapTotal,
      usedBytes: swapUsed,
      freeBytes: swapFree,
      percent: swapTotal > 0 ? round1((swapUsed / swapTotal) * 100) : 0,
    },
  };
}

function sampleOsCpu() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  return { idle, total, cores: cpus.length };
}

function computeCpuDelta(prev, curr) {
  const totalDelta = curr.total - prev.total;
  const idleDelta = curr.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  return round1(Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100)));
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readDiskUsage(rootfsPath) {
  const candidates = [rootfsPath, process.platform === 'win32' ? process.cwd() : '/'];
  for (const target of candidates) {
    try {
      const stats = await fs.statfs(target);
      const blockSize = Number(stats.bsize);
      const totalBytes = Number(stats.blocks) * blockSize;
      const freeBytes = Number(stats.bfree) * blockSize;
      const availableBytes = Number(stats.bavail) * blockSize;
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      const percent = totalBytes > 0 ? round1((usedBytes / totalBytes) * 100) : 0;
      return { path: target, totalBytes, usedBytes, availableBytes, percent };
    } catch {
      // try fallback
    }
  }
  return { path: rootfsPath, totalBytes: 0, usedBytes: 0, availableBytes: 0, percent: 0 };
}

export async function getHostMetrics({ hostProcPath = '/host/proc', hostRootfsPath = '/host/rootfs' } = {}) {
  const procStatPath = path.join(hostProcPath, 'stat');
  const procMemPath = path.join(hostProcPath, 'meminfo');
  const procUptimePath = path.join(hostProcPath, 'uptime');
  const procLoadPath = path.join(hostProcPath, 'loadavg');

  let useHostProc = false;
  try {
    await fs.access(procMemPath);
    useHostProc = true;
  } catch {
    useHostProc = false;
  }

  const disk = await readDiskUsage(hostRootfsPath);

  if (useHostProc) {
    let [statContent, memContent, uptimeContent, loadContent] = await Promise.all([
      fs.readFile(procStatPath, 'utf8'),
      fs.readFile(procMemPath, 'utf8'),
      fs.readFile(procUptimePath, 'utf8').catch(() => '0'),
      fs.readFile(procLoadPath, 'utf8').catch(() => '0 0 0'),
    ]);

    let currCpu = parseProcStat(statContent);
    if (!prevProcCpu && currCpu) {
      prevProcCpu = currCpu;
      await sleep(150);
      statContent = await fs.readFile(procStatPath, 'utf8');
      currCpu = parseProcStat(statContent);
    }

    const cpuPercent = prevProcCpu && currCpu ? computeCpuDelta(prevProcCpu, currCpu) : 0;
    if (currCpu) prevProcCpu = currCpu;

    const { ram, swap } = parseProcMeminfo(memContent);
    const uptimeSeconds = Math.floor(Number(uptimeContent.trim().split(/\s+/)[0] || 0));
    const loadAvg = loadContent
      .trim()
      .split(/\s+/)
      .slice(0, 3)
      .map((n) => Number(n) || 0);

    return {
      source: 'host-proc',
      hostname: os.hostname(),
      cpu: {
        percent: cpuPercent,
        cores: os.cpus().length,
        loadAvg,
      },
      ram,
      swap,
      disk,
      uptimeSeconds,
      timestamp: new Date().toISOString(),
    };
  }

  // Local development fallback (e.g. Windows / macOS without /host/proc)
  let currOs = sampleOsCpu();
  if (!prevOsCpu) {
    prevOsCpu = currOs;
    await sleep(150);
    currOs = sampleOsCpu();
  }
  const cpuPercent = computeCpuDelta(prevOsCpu, currOs);
  prevOsCpu = currOs;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);

  return {
    source: 'local-os',
    hostname: os.hostname(),
    cpu: {
      percent: cpuPercent,
      cores: currOs.cores,
      loadAvg: os.loadavg().map(round1),
    },
    ram: {
      totalBytes: totalMem,
      usedBytes: usedMem,
      availableBytes: freeMem,
      percent: totalMem > 0 ? round1((usedMem / totalMem) * 100) : 0,
    },
    swap: {
      totalBytes: 0,
      usedBytes: 0,
      freeBytes: 0,
      percent: 0,
    },
    disk,
    uptimeSeconds: Math.floor(os.uptime()),
    timestamp: new Date().toISOString(),
  };
}
