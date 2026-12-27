import { buildRuntimeUrls, formatHostForUrl, resolveLocalNetworkHost } from '../../config/runtime.js';
import net from 'node:net';
import os from 'node:os';
import {
  COLLABORATION_JOURNAL_PATH_ENV,
  RUN_ACK_ENV_KEYS,
  RUN_HELP_LINES,
  RUN_LOOPBACK_HOSTS,
  RUN_OPTION_FLAGS,
  RUN_PORT_LIMITS,
  RUN_TEAM_MODE_BIND_HOST,
  RUN_TEAM_MODE_HOST_ENV,
  RUN_TEAM_MODE_HOST_FALLBACK,
} from './runParams.js';

const RUN_VALUE_FLAGS = {
  [RUN_OPTION_FLAGS.webHost]: { section: 'web', key: 'host', type: 'host' },
  [RUN_OPTION_FLAGS.webPort]: { section: 'web', key: 'port', type: 'port' },
  [RUN_OPTION_FLAGS.webBindHost]: { section: 'web', key: 'bindHost', type: 'host' },
  [RUN_OPTION_FLAGS.apiHost]: { section: 'api', key: 'host', type: 'host' },
  [RUN_OPTION_FLAGS.apiPort]: { section: 'api', key: 'port', type: 'port' },
  [RUN_OPTION_FLAGS.apiBindHost]: { section: 'api', key: 'bindHost', type: 'host' },
  [RUN_OPTION_FLAGS.ikdHost]: { section: 'ikd', key: 'host', type: 'host' },
  [RUN_OPTION_FLAGS.ikdPort]: { section: 'ikd', key: 'port', type: 'port' },
};

function normalizeOptionToken(token) {
  if (typeof token !== 'string') {
    return { flag: '', inlineValue: null };
  }
  const separatorIndex = token.indexOf('=');
  if (separatorIndex < 0) {
    return { flag: token, inlineValue: null };
  }
  return {
    flag: token.slice(0, separatorIndex),
    inlineValue: token.slice(separatorIndex + 1),
  };
}

function requireOptionValue(flag, inlineValue, argv, index) {
  if (inlineValue !== null) {
    return { value: inlineValue, nextIndex: index };
  }
  const nextValue = argv[index + 1];
  if (typeof nextValue !== 'string' || !nextValue || nextValue.startsWith('-')) {
    throw new Error(`${flag} requires a value`);
  }
  return { value: nextValue, nextIndex: index + 1 };
}

function parsePortValue(flag, rawValue) {
  const parsed = Number(rawValue);
  if (!/^\d+$/.test(rawValue) || !Number.isInteger(parsed)) {
    throw new Error(`${flag} must be an integer port`);
  }
  if (parsed < RUN_PORT_LIMITS.min || parsed > RUN_PORT_LIMITS.max) {
    throw new Error(
      `${flag} must be between ${RUN_PORT_LIMITS.min} and ${RUN_PORT_LIMITS.max}`
    );
  }
  return parsed;
}

function parseHostValue(flag, rawValue) {
  const normalized = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!normalized) {
    throw new Error(`${flag} requires a non-empty host`);
  }
  return normalized;
}

function assignOverride(overrides, section, key, value) {
  if (!overrides[section]) {
    overrides[section] = {};
  }
  overrides[section][key] = value;
}

function normalizeHost(host) {
  const trimmed = typeof host === 'string' ? host.trim() : '';
  if (!trimmed) {
    return '';
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed.slice(1, -1).toLowerCase();
  }
  return trimmed.toLowerCase();
}

export function parseRunArgs(argv = process.argv.slice(2)) {
  const parsedRunArgs = {
    ackRemoteExposure: false,
    allowRemote: false,
    allowOutdated: false,
    debug: false,
    help: false,
    overrides: {},
    teamHost: null,
    teamMode: false,
    unknownArgs: [],
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const { flag, inlineValue } = normalizeOptionToken(token);

    if (inlineValue !== null && Object.values(RUN_OPTION_FLAGS).includes(flag) &&
        !RUN_VALUE_FLAGS[flag] && flag !== RUN_OPTION_FLAGS.teamHost) {
      throw new Error(`${flag} does not accept a value`);
    }
    if (flag === RUN_OPTION_FLAGS.debug) {
      parsedRunArgs.debug = true;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.help || flag === RUN_OPTION_FLAGS.helpShort) {
      parsedRunArgs.help = true;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.teamMode) {
      parsedRunArgs.teamMode = true;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.teamHost) {
      const optionValue = requireOptionValue(flag, inlineValue, argv, index);
      parsedRunArgs.teamHost = parseHostValue(flag, optionValue.value);
      index = optionValue.nextIndex;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.allowRemote) {
      parsedRunArgs.allowRemote = true;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.allowOutdated) {
      parsedRunArgs.allowOutdated = true;
      continue;
    }
    if (flag === RUN_OPTION_FLAGS.ackRemoteExposure) {
      parsedRunArgs.ackRemoteExposure = true;
      continue;
    }
    const valueFlag = RUN_VALUE_FLAGS[flag];
    if (valueFlag) {
      const optionValue = requireOptionValue(flag, inlineValue, argv, index);
      const parsedValue =
        valueFlag.type === 'port'
          ? parsePortValue(flag, optionValue.value)
          : parseHostValue(flag, optionValue.value);
      assignOverride(parsedRunArgs.overrides, valueFlag.section, valueFlag.key, parsedValue);
      index = optionValue.nextIndex;
      continue;
    }

    parsedRunArgs.unknownArgs.push(token);
  }

  return parsedRunArgs;
}

export function resolveTeamModeHost({
  explicitHost = null,
  env = process.env,
  networkInterfaces = os.networkInterfaces,
} = {}) {
  const normalizedExplicitHost = parseOptionalTeamHost(explicitHost);
  if (normalizedExplicitHost) {
    return normalizedExplicitHost;
  }
  const normalizedEnvHost = parseOptionalTeamHost(env[RUN_TEAM_MODE_HOST_ENV]);
  if (normalizedEnvHost) {
    return normalizedEnvHost;
  }
  const host = resolveLocalNetworkHost({ networkInterfaces });
  return isLoopbackHost(host) ? RUN_TEAM_MODE_HOST_FALLBACK : host;
}

function parseOptionalTeamHost(value) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || null;
}

export function applyTeamModeRuntimeProfile(runtimeConfig, { publicHost }) {
  const host = parseOptionalTeamHost(publicHost) || RUN_TEAM_MODE_HOST_FALLBACK;
  return {
    ...runtimeConfig,
    web: {
      ...runtimeConfig.web,
      host,
      bindHost: RUN_TEAM_MODE_BIND_HOST,
    },
  };
}

export function applyTeamSharingGatewayRuntimeProfile(runtimeConfig) {
  return {
    ...runtimeConfig,
    web: {
      ...runtimeConfig.web,
      bindHost: RUN_TEAM_MODE_BIND_HOST,
    },
  };
}

export function buildTeamSharingWebBaseUrl(
  runtimeConfig,
  { publicHost = null, networkInterfaces = os.networkInterfaces } = {},
) {
  const explicitHost = parseOptionalTeamHost(publicHost);
  if (explicitHost && !isLoopbackHost(explicitHost)) {
    return `http://${formatHostForUrl(explicitHost)}:${runtimeConfig.web.port}`;
  }
  if (!isRemoteBindHost(runtimeConfig.web.bindHost)) {
    return '';
  }
  const configuredHost = parseOptionalTeamHost(runtimeConfig.web.host);
  const host = configuredHost && !isLoopbackHost(configuredHost)
    ? configuredHost
    : resolveLocalNetworkHost({ networkInterfaces });
  if (isLoopbackHost(host)) {
    return '';
  }
  return `http://${formatHostForUrl(host)}:${runtimeConfig.web.port}`;
}

export function shouldExposeIkdRuntime({
  shouldStartIkd = false,
  ikdManifestAvailable = false,
  cargoAvailable = false,
} = {}) {
  return Boolean(shouldStartIkd && ikdManifestAvailable && cargoAvailable);
}

export function resolveLocalNetworkUrl(runtimeConfig, { networkInterfaces = os.networkInterfaces } = {}) {
  if (!isRemoteBindHost(runtimeConfig.web.bindHost)) {
    return null;
  }
  const host = resolveLocalNetworkHost({ networkInterfaces });
  if (isLoopbackHost(host)) {
    return null;
  }
  return `http://${formatHostForUrl(host)}:${runtimeConfig.web.port}`;
}

export function buildStartupOverviewLines({
  localNetworkUrl = null,
  remoteExposureIssues = [],
  runtimeConfig,
  runtimeUrls,
  teamMode = false,
  teamSharingGateway = false,
}) {
  const lines = [];

  if (teamMode) {
    lines.push(
      `Team URL: ${runtimeUrls.webBaseUrl}`,
      'Access: same Wi-Fi or Tailnet; editing is controlled by share links.',
      'Owner: open the Team URL, open Share, then send viewer/editor links.',
      'Controls: Share can lock editing or reset the editor link.'
    );
  } else {
    const hasRemoteExposure = remoteExposureIssues.length > 0;
    const hasRemoteFrontendExposure = remoteExposureIssues.some(
      ({ service }) => service === 'frontend'
    );
    const ownerAccessUrl = hasRemoteFrontendExposure
      ? buildFrontendReadyUrl(runtimeConfig)
      : runtimeUrls.webBaseUrl;
    const networkAccessUrl = localNetworkUrl || runtimeUrls.webBaseUrl;
    const hasSeparateLocalNetworkUrl = Boolean(
      localNetworkUrl && localNetworkUrl !== runtimeUrls.webBaseUrl
    );
    const hasSeparateNetworkAccessUrl = Boolean(
      hasRemoteFrontendExposure &&
        networkAccessUrl &&
        networkAccessUrl !== ownerAccessUrl
    );
    const accessLine = hasRemoteExposure
      ? hasRemoteFrontendExposure
        ? 'Access: frontend is bound to the network; remote browsers are blocked until Team sharing is on.'
        : 'Access: network access is enabled; use only on a trusted network.'
      : teamSharingGateway
        ? 'Access: local by default; remote browsers are blocked until Team sharing is on.'
        : 'Access: only this laptop.';
    const sharingLine = hasRemoteExposure
      ? hasRemoteFrontendExposure
        ? 'Sharing: turn on Share locally before sending the network link.'
        : hasSeparateLocalNetworkUrl
          ? 'Sharing: use the Direct access link from devices on this trusted network.'
          : 'Sharing: use the Open URDF Studio link from devices on this trusted network.'
      : teamSharingGateway
        ? 'Sharing: open Share to turn Wi-Fi/Tailnet invites on or off in this session.'
        : 'Sharing: localhost links work only on this computer.';
    lines.push(
      `Open URDF Studio: ${ownerAccessUrl}`,
      accessLine,
      sharingLine
    );
    if (teamSharingGateway) {
      // In gated local mode the non-loopback bind is an implementation detail used
      // for WSL/owner access stability, not a user-facing entry point.
    } else if (hasSeparateNetworkAccessUrl) {
      lines.push(`Network link: ${networkAccessUrl}`);
    } else if (hasSeparateLocalNetworkUrl) {
      lines.push(`Direct access: ${localNetworkUrl}`);
    }
  }

  return lines;
}

export function buildTeamModeGuideLines({ hasSimulatorApiToken = false, runtimeUrls }) {
  const lines = [
    'Team URL: ' + runtimeUrls.webBaseUrl,
    'Owner: open the Team URL, open Share, then send viewer/editor links.',
    'Controls: Share can lock editing or reset the editor link.',
    'Audit journal: set ' + COLLABORATION_JOURNAL_PATH_ENV + '=/secure/path/collaboration.ndjson to retain append-only room records without bearer tokens.',
    hasSimulatorApiToken
      ? 'Advanced: operator API token auth is configured for non-collaboration backend routes.'
      : 'Advanced: operator API is disabled for teammates; collaboration links only grant room editing/viewing.',
  ];
  return lines;
}

export function mergeRuntimeConfig(baseConfig, overrides = {}) {
  return {
    ...baseConfig,
    web: { ...baseConfig.web, ...(overrides.web || {}) },
    api: { ...baseConfig.api, ...(overrides.api || {}) },
    ikd: { ...baseConfig.ikd, ...(overrides.ikd || {}) },
    ik: baseConfig.ik,
  };
}

export function isLoopbackHost(host) {
  return RUN_LOOPBACK_HOSTS.has(normalizeHost(host));
}

export function isRemoteBindHost(host) {
  const normalized = normalizeHost(host);
  return normalized.length > 0 && !RUN_LOOPBACK_HOSTS.has(normalized);
}

export function getRemoteBindingIssues(runtimeConfig, { allowGatedFrontend = false } = {}) {
  const issues = [];
  if (isRemoteBindHost(runtimeConfig.web.bindHost) && !allowGatedFrontend) {
    issues.push({ service: 'frontend', host: runtimeConfig.web.bindHost, port: runtimeConfig.web.port });
  }
  if (isRemoteBindHost(runtimeConfig.api.bindHost)) {
    issues.push({ service: 'backend API', host: runtimeConfig.api.bindHost, port: runtimeConfig.api.port });
  }
  if (runtimeConfig.ikd.enabled && isRemoteBindHost(runtimeConfig.ikd.host)) {
    issues.push({ service: 'native IKD', host: runtimeConfig.ikd.host, port: runtimeConfig.ikd.port });
  }
  return issues;
}

export function assertRemoteBindingsAllowed(runtimeConfig, { allowGatedFrontend = false, allowRemote = false } = {}) {
  const issues = getRemoteBindingIssues(runtimeConfig, { allowGatedFrontend });
  if (issues.length > 0 && !allowRemote) {
    const summary = issues
      .map(({ service, host, port }) => `${service}=${formatHostForUrl(host)}:${port}`)
      .join(', ');
    throw new Error(
      `Refusing remote bind without ${RUN_OPTION_FLAGS.allowRemote}: ${summary}`
    );
  }
  return issues;
}

export function isTruthyEnvValue(value) {
  return typeof value === 'string' && ['1', 'true', 'yes'].includes(value.trim().toLowerCase());
}

export function getMissingSecurityAcknowledgements(
  {
    ackRemoteExposure = false,
    allowRemote = false,
  } = {},
  {
    env = process.env,
    remoteExposureIssues = [],
  } = {}
) {
  const missingAcknowledgements = [];

  if (
    allowRemote &&
    remoteExposureIssues.length > 0 &&
    !ackRemoteExposure &&
    !isTruthyEnvValue(env[RUN_ACK_ENV_KEYS.remoteExposure])
  ) {
    missingAcknowledgements.push({
      kind: 'remoteExposure',
      flag: RUN_OPTION_FLAGS.ackRemoteExposure,
      envKey: RUN_ACK_ENV_KEYS.remoteExposure,
    });
  }

  return missingAcknowledgements;
}

export function formatMissingAcknowledgementsMessage(missingAcknowledgements) {
  const labels = {
    remoteExposure: 'remote exposure mode',
  };
  return missingAcknowledgements
    .map(
      ({ kind, flag, envKey }) =>
        `${labels[kind] || kind} requires acknowledgement via ${flag} or ${envKey}=1`
    )
    .join('; ');
}

export function buildSecurityPostureLines({
  remoteExposureIssues = [],
  runtimeConfig,
  teamSharingGateway = false,
}) {
  const lines = [
    `frontend bind: ${formatBindAddress(runtimeConfig.web.bindHost, runtimeConfig.web.port)}`,
    `backend bind: ${formatBindAddress(runtimeConfig.api.bindHost, runtimeConfig.api.port)}`,
    `team sharing gate: ${teamSharingGateway ? 'remote frontend blocked until enabled' : 'disabled'}`,
  ];

  lines.push(`network exposure: ${remoteExposureIssues.length > 0 ? 'remote bind allowed' : 'loopback only'}`);
  return lines;
}

export function buildLoopbackApiBaseUrl(runtimeConfig) {
  return `http://${formatHostForUrl(runtimeConfig.api.bindHost)}:${runtimeConfig.api.port}`;
}

export function buildFrontendReadyUrl(runtimeConfig) {
  const readyHost = isRemoteBindHost(runtimeConfig.web.bindHost)
    ? '127.0.0.1'
    : runtimeConfig.web.bindHost;
  return `http://${formatHostForUrl(readyHost)}:${runtimeConfig.web.port}`;
}

export function applyRuntimeEnvOverrides(env, runtimeConfig, { preview = false } = {}) {
  const runtimeUrls = buildRuntimeUrls(runtimeConfig);
  const ikdApproachWsUrl = `ws://${formatHostForUrl(runtimeConfig.ikd.host)}:${runtimeConfig.ikd.port}/approach/ws`;
  return {
    ...env,
    URDF_WEB_HOST: runtimeConfig.web.host,
    URDF_WEB_PORT: String(runtimeConfig.web.port),
    URDF_WEB_BIND_HOST: runtimeConfig.web.bindHost,
    URDF_API_HOST: runtimeConfig.api.host,
    URDF_API_PORT: String(runtimeConfig.api.port),
    URDF_API_BIND_HOST: runtimeConfig.api.bindHost,
    URDF_IKD_HOST: runtimeConfig.ikd.host,
    URDF_IKD_PORT: String(runtimeConfig.ikd.port),
    ...(preview ? { URDF_STUDIO_PREVIEW: "1" } : {}),
    VITE_API_BASE_URL: preview ? "/api" : runtimeUrls.apiBaseUrl,
    VITE_IKD_BASE_URL: runtimeUrls.ikdBaseUrl,
    VITE_IKD_WS_URL: runtimeUrls.ikdWsUrl,
    VITE_IKD_APPROACH_WS_URL: ikdApproachWsUrl,
  };
}

const PORT_RECOVERY_ATTEMPTS = 20;

function isPortRecoveryEligible(host, pinned, { allowRemoteBind = false } = {}) {
  return pinned !== true && (isLoopbackHost(host) || (allowRemoteBind && isRemoteBindHost(host)));
}

function checkPortAvailability(host, port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', (error) => {
      if (error && (error.code === 'EADDRINUSE' || error.code === 'EACCES')) {
        resolve(false);
        return;
      }
      reject(error);
    });
    server.listen({ host, port, exclusive: true }, () => {
      server.close((closeError) => {
        if (closeError) {
          reject(closeError);
          return;
        }
        resolve(true);
      });
    });
  });
}

async function findNextAvailablePort(
  host,
  preferredPort,
  {
    maxAttempts = PORT_RECOVERY_ATTEMPTS,
    portAvailabilityChecker = checkPortAvailability,
  } = {}
) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const candidatePort = preferredPort + attempt;
    if (candidatePort > RUN_PORT_LIMITS.max) {
      break;
    }
    const available = await portAvailabilityChecker(host, candidatePort);
    if (available) {
      return candidatePort;
    }
  }
  return null;
}

export async function recoverLoopbackPorts(
  runtimeConfig,
  {
    webPortPinned = false,
    apiPortPinned = false,
    ikdPortPinned = false,
    portAvailabilityChecker = checkPortAvailability,
  } = {}
) {
  const nextConfig = {
    ...runtimeConfig,
    web: { ...runtimeConfig.web },
    api: { ...runtimeConfig.api },
    ikd: { ...runtimeConfig.ikd },
  };
  const notices = [];
  const diagnostics = [];

  if (isPortRecoveryEligible(nextConfig.web.bindHost, webPortPinned, { allowRemoteBind: true })) {
    const resolvedPort = await findNextAvailablePort(nextConfig.web.bindHost, nextConfig.web.port, {
      portAvailabilityChecker,
    });
    if (resolvedPort !== null && resolvedPort !== nextConfig.web.port) {
      notices.push(
        `Frontend port ${nextConfig.web.port} was busy on ${formatHostForUrl(nextConfig.web.bindHost)}; using ${resolvedPort} instead.`
      );
      nextConfig.web.port = resolvedPort;
    }
  }

  if (isPortRecoveryEligible(nextConfig.api.bindHost, apiPortPinned)) {
    const resolvedPort = await findNextAvailablePort(nextConfig.api.bindHost, nextConfig.api.port, {
      portAvailabilityChecker,
    });
    if (resolvedPort !== null && resolvedPort !== nextConfig.api.port) {
      diagnostics.push(
        `Backend API port ${nextConfig.api.port} was busy on ${formatHostForUrl(nextConfig.api.bindHost)}; using ${resolvedPort} instead.`
      );
      nextConfig.api.port = resolvedPort;
    }
  }

  if (
    nextConfig.ikd.enabled &&
    isPortRecoveryEligible(nextConfig.ikd.host, ikdPortPinned)
  ) {
    const resolvedPort = await findNextAvailablePort(nextConfig.ikd.host, nextConfig.ikd.port, {
      portAvailabilityChecker,
    });
    if (resolvedPort !== null && resolvedPort !== nextConfig.ikd.port) {
      notices.push(
        `IKD port ${nextConfig.ikd.port} was busy on ${formatHostForUrl(nextConfig.ikd.host)}; using ${resolvedPort} instead.`
      );
      nextConfig.ikd.port = resolvedPort;
    }
  }

  return {
    notices,
    diagnostics,
    runtimeConfig: nextConfig,
  };
}

export function formatBindAddress(host, port) {
  return `${formatHostForUrl(host)}:${port}`;
}

export function formatUnknownRunArgsMessage(unknownArgs) {
  return `Unknown start option(s): ${unknownArgs.join(', ')}. Use ${RUN_OPTION_FLAGS.help} for supported options.`;
}

export function buildRunHelpText() {
  return RUN_HELP_LINES.join('\n');
}

export { buildRuntimeUrls };
