export const RUN_PORT_LIMITS = {
  min: 1,
  max: 65535,
};

export const RUN_SHUTDOWN_GRACE_MS = 500;
export const RUN_STALE_PROCESS_CLEANUP_GRACE_MS = 250;
export const RUN_BACKEND_READY_TIMEOUT_MS = 30_000;
export const RUN_FRONTEND_READY_TIMEOUT_MS = 30_000;
export const RUN_READY_POLL_INTERVAL_MS = 250;
export const RUN_READY_REQUEST_TIMEOUT_MS = 1_000;
export const RUN_SKIP_STALE_PROCESS_CLEANUP_ENV = 'URDF_STUDIO_SKIP_STALE_CLEANUP';
export const RUN_TEAM_MODE_HOST_ENV = 'URDF_STUDIO_TEAM_HOST';
export const RUN_TEAM_MODE_BIND_HOST = '0.0.0.0';
export const RUN_TEAM_MODE_HOST_FALLBACK = 'localhost';
export const RUN_TEAM_MODE_NETWORK_FAMILY = 'IPv4';
export const RUN_TEAM_MODE_NETWORK_FAMILY_NUMBER = 4;
export const COLLABORATION_JOURNAL_PATH_ENV = 'URDF_COLLABORATION_JOURNAL_PATH';

export const RUN_OPTION_FLAGS = {
  help: '--help',
  debug: '--debug',
  helpShort: '-h',
  teamMode: '--team',
  teamHost: '--team-host',
  allowRemote: '--allow-remote',
  allowOutdated: '--allow-outdated',
  ackRemoteExposure: '--ack-remote-exposure',
  webHost: '--web-host',
  webPort: '--web-port',
  webBindHost: '--web-bind-host',
  apiHost: '--api-host',
  apiPort: '--api-port',
  apiBindHost: '--api-bind-host',
  ikdHost: '--ikd-host',
  ikdPort: '--ikd-port',
};

export const RUN_LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

export const RUN_ACK_ENV_KEYS = {
  remoteExposure: 'URDF_STUDIO_ACK_REMOTE_EXPOSURE',
};

export const RUN_UPDATE_CHECK_ENV_KEYS = {
  allowOutdated: 'URDF_STUDIO_ALLOW_OUTDATED',
  skip: 'URDF_STUDIO_SKIP_UPDATE_CHECK',
};

export const RUN_UPDATE_CHECK_REMOTE_NAME = 'origin';
export const RUN_UPDATE_CHECK_DEFAULT_BRANCH = 'main';
export const RUN_UPDATE_CHECK_CACHE_FILE = '.urdf-studio-version-check.json';
export const RUN_UPDATE_CHECK_CACHE_VERSION = 1;
export const RUN_UPDATE_CHECK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const RUN_UPDATE_CHECK_TIMEOUT_MS = 5_000;
export const RUN_UPDATE_CHECK_API_BASE_URL = 'https://api.github.com';
export const RUN_UPDATE_CHECK_GIT_REMOTE_HEAD_REF = 'refs/remotes/origin/HEAD';

export const RUN_ACKNOWLEDGEMENT_TOKENS = {
  remoteExposure: 'REMOTE',
};

export const RUN_HELP_LINES = [
  'Usage: npm start -- [options]   or   urdf-studio start [options]',
  '',
  'Local session',
  '  npm start              Open Studio locally',
  '  --debug                Show diagnostics, addresses and service logs',
  '  -h, --help             Show this help',
  '',
  'Sharing',
  '  --team                 Start a shared session (also npm run team)',
  '  --team-host <host>     Override the detected team address',
  '  --allow-remote         Permit non-loopback binds',
  '  --ack-remote-exposure  Acknowledge network exposure',
  '',
  'Network overrides',
  '  --web-port <port>      Studio port',
  '  --api-port <port>      Backend port',
  '  --ikd-port <port>      Native IK port',
  '  --web-host <host>      Studio URL host',
  '  --api-host <host>      Backend URL host',
  '  --web-bind-host <host> Studio bind address',
  '  --api-bind-host <host> Backend bind address',
  '  --ikd-host <host>      Native IK bind address',
  '',
  '  --allow-outdated       Bypass the official version check for this session',
  '',
  'Example: npm start -- --debug --web-port 5174',
];
