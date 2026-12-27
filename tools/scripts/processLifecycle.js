import { readFileSync, readdirSync, readlinkSync } from 'fs';
import { resolve } from 'path';

export function shouldUseManagedProcessGroup(platform = process.platform) {
  return platform !== 'win32';
}

export function buildManagedSpawnOptions(options = {}, { platform = process.platform } = {}) {
  if (!shouldUseManagedProcessGroup(platform)) {
    return { ...options };
  }

  return {
    ...options,
    detached: true,
  };
}

export function terminateManagedProcess(
  childProcess,
  signal = 'SIGTERM',
  { platform = process.platform, killProcess = process.kill } = {}
) {
  if (!childProcess) {
    return false;
  }

  if (shouldUseManagedProcessGroup(platform) && typeof childProcess.pid === 'number') {
    try {
      killProcess(-childProcess.pid, signal);
      return true;
    } catch (error) {
      if (error?.code === 'ESRCH') {
        return false;
      }
    }
  }

  if (typeof childProcess.kill !== 'function') {
    return false;
  }

  return childProcess.kill(signal) !== false;
}

function readNullSeparatedFile(path) {
  try {
    return readFileSync(path, 'utf8').split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

function readProcessCwd(pid, procDir = '/proc') {
  try {
    return readlinkSync(`${procDir}/${pid}/cwd`);
  } catch {
    return '';
  }
}

const OWNER = "URDF_STUDIO_LAUNCHER=";

export function managedProcessEnv(env) {
  const launcher = readProcessStat(process.pid, "/proc");
  return launcher?.started ? { ...env, URDF_STUDIO_LAUNCHER: `${process.pid}:${launcher.started}` } : env;
}

function readProcessStat(pid, procDir) {
  try {
    const stat = readFileSync(`${procDir}/${pid}/stat`, 'utf8');
    const commandEnd = stat.lastIndexOf(')');
    if (commandEnd < 0) return null;
    const fields = stat.slice(commandEnd + 2).trim().split(/\s+/);
    const processGroupId = Number(fields[2]);
    return Number.isSafeInteger(processGroupId) && processGroupId > 0
      ? { processGroupId, started: fields[19], state: fields[0] } : null;
  } catch {
    return null;
  }
}

function listProcessIds(procDir = '/proc') {
  try {
    return readdirSync(procDir)
      .map((entry) => Number(entry))
      .filter((pid) => Number.isInteger(pid) && pid > 0);
  } catch {
    return [];
  }
}

function isSameOrNestedPath(candidatePath, rootDir) {
  if (!candidatePath) return false;
  const normalizedCandidate = resolve(candidatePath);
  const normalizedRoot = resolve(rootDir);
  return normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}/`);
}

function isOrphaned(owner, procDir) {
  const match = /^(\d+):(\d+)$/.exec(owner);
  if (!match) return false;
  const pid = Number(match[1]);
  const launcher = readProcessStat(pid, procDir);
  if (launcher) return launcher.state === "Z" || launcher.started !== match[2];
  return !listProcessIds(procDir).includes(pid);
}

export function findStaleUrdfStudioProcessGroups({
  currentPid = process.pid,
  platform = process.platform,
  procDir = '/proc',
  rootDir,
} = {}) {
  if (!rootDir || platform !== 'linux') return [];
  const currentGroup = readProcessStat(currentPid, procDir)?.processGroupId;
  const groups = new Map();
  for (const pid of listProcessIds(procDir)) {
    const stat = readProcessStat(pid, procDir);
    if (!stat || stat.processGroupId === currentGroup || pid === currentPid) continue;
    const { processGroupId } = stat;
    const members = groups.get(processGroupId) ?? [];
    members.push(pid);
    groups.set(processGroupId, members);
  }

  // A command line cannot distinguish an orphan from a separately started dev server.
  // Only detached groups owned by a dead launcher qualify, and every member must agree.
  const stale = [];
  for (const [processGroupId, members] of groups) {
    if (!members.includes(processGroupId) || !isSameOrNestedPath(readProcessCwd(processGroupId, procDir), rootDir)) continue;
    const marker = readNullSeparatedFile(`${procDir}/${processGroupId}/environ`).find(entry => entry.startsWith(OWNER));
    if (!marker || !isOrphaned(marker.slice(OWNER.length), procDir)) continue;
    if (!members.every(pid => readNullSeparatedFile(`${procDir}/${pid}/environ`).includes(marker))) continue;
    stale.push({ processGroupId, processes: members.map(pid => ({
      pid, command: readNullSeparatedFile(`${procDir}/${pid}/cmdline`).join(' '),
    })) });
  }
  return stale;
}

export function terminateStaleUrdfStudioProcessGroups({
  currentPid = process.pid,
  killProcess = process.kill,
  platform = process.platform,
  procDir = '/proc',
  rootDir,
  signal = 'SIGTERM',
} = {}) {
  const groups = findStaleUrdfStudioProcessGroups({ currentPid, platform, procDir, rootDir });
  const terminated = [];
  for (const group of groups) {
    try {
      killProcess(-group.processGroupId, signal);
      terminated.push(group);
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        throw error;
      }
    }
  }
  return terminated;
}
