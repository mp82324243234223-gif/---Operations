const config = require('../config/env');

const SERVER_CACHE_TTL_MS = 5000;
let cachedSnapshot = null;
let cachedAt = 0;
let rateLimitedUntil = 0;

class ErlcApiError extends Error {
  constructor(message, { status = 500, code = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'ErlcApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

function isConfigured() {
  return Boolean(config.erlc.apiKey && config.erlc.apiKey.length > 0);
}

function mapErlcErrorMessage(status, data) {
  const code = data && typeof data.code !== 'undefined' ? Number(data.code) : null;
  const apiMessage = data && data.message ? String(data.message) : '';

  if (code === 1001) {
    return 'ER:LC server is currently offline or has no active players in-game (PRC Code 1001).';
  }
  if (code === 2000 || status === 401 || status === 403) {
    return 'ER:LC API authorization failed. Verify ERLC_API_KEY and ensure your host IP is allowlisted at api.erlc.gg/server-owners if IP allowlisting is enabled.';
  }
  if (code === 4001 || status === 429) {
    return 'ER:LC API rate limit reached. Please wait a few seconds before trying again.';
  }
  if (code === 9998) {
    return 'Server IP is not allowlisted in your ER:LC Server Owners dashboard (api.erlc.gg/server-owners).';
  }
  if (status === 404) {
    return 'Requested ER:LC API endpoint is unavailable or unsupported on the configured API version.';
  }
  return apiMessage || `ER:LC API returned HTTP ${status}.`;
}

async function request(path, { method = 'GET', body = null, queryParams = null } = {}) {
  if (!isConfigured()) {
    throw new ErlcApiError('ER:LC API key is not configured on the server (ERLC_API_KEY).', { status: 503 });
  }

  const now = Date.now();
  if (now < rateLimitedUntil) {
    const waitSec = Math.ceil((rateLimitedUntil - now) / 1000);
    throw new ErlcApiError(`ER:LC API rate limited. Retry in ${waitSec}s.`, {
      status: 429,
      code: 4001,
      retryAfter: waitSec,
    });
  }

  const url = new URL(`${config.erlc.baseUrl}${path}`);
  if (queryParams) {
    for (const [key, val] of Object.entries(queryParams)) {
      if (val) url.searchParams.set(key, 'true');
    }
  }

  const headers = {
    'Server-Key': config.erlc.apiKey,
    Accept: 'application/json',
  };
  if (config.erlc.globalKey) {
    headers.Authorization = config.erlc.globalKey;
  }
  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  let response;
  try {
    response = await fetch(url.toString(), {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    throw new ErlcApiError(`Unable to reach ER:LC API: ${err.message}`, { status: 502 });
  }

  const retryAfterHeader = response.headers.get('retry-after');
  if (response.status === 429 && retryAfterHeader) {
    const retryMs = (Number(retryAfterHeader) || 5) * 1000;
    rateLimitedUntil = Date.now() + retryMs;
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    throw new ErlcApiError(mapErlcErrorMessage(response.status, data), {
      status: response.status,
      code: data?.code ?? null,
      retryAfter: retryAfterHeader ? Number(retryAfterHeader) : null,
    });
  }

  return data;
}

async function getServerSnapshot(options = {}, { bypassCache = false } = {}) {
  const hasIncludes = Object.values(options).some(Boolean);
  if (!hasIncludes && !bypassCache && cachedSnapshot && Date.now() - cachedAt < SERVER_CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  const data = await request('/server', { queryParams: options });
  if (!hasIncludes) {
    cachedSnapshot = data;
    cachedAt = Date.now();
  }
  return data;
}

async function getStatistics() {
  return getServerSnapshot({});
}

async function getPlayers() {
  const data = await getServerSnapshot({ Players: true, Staff: true, Queue: true });
  return {
    serverName: data.Name,
    currentPlayers: data.CurrentPlayers ?? (Array.isArray(data.Players) ? data.Players.length : 0),
    maxPlayers: data.MaxPlayers ?? 0,
    players: Array.isArray(data.Players) ? data.Players : [],
    queue: Array.isArray(data.Queue) ? data.Queue : [],
    staff: data.Staff || { Admins: {}, Mods: {}, Helpers: {} },
  };
}

async function getVehicles() {
  const data = await getServerSnapshot({ Vehicles: true });
  return {
    serverName: data.Name,
    vehicles: Array.isArray(data.Vehicles) ? data.Vehicles : [],
  };
}

async function getKillLogs() {
  const data = await getServerSnapshot({ KillLogs: true });
  return {
    serverName: data.Name,
    killLogs: Array.isArray(data.KillLogs) ? data.KillLogs : [],
  };
}

async function getJoinLogs() {
  const data = await getServerSnapshot({ JoinLogs: true });
  return {
    serverName: data.Name,
    joinLogs: Array.isArray(data.JoinLogs) ? data.JoinLogs : [],
  };
}

async function executeCommand(commandString) {
  const trimmed = String(commandString || '').trim();
  if (!trimmed) {
    throw new ErlcApiError('Command cannot be empty.', { status: 400 });
  }
  const normalized = trimmed.startsWith(':') ? trimmed : `:${trimmed}`;
  return request('/server/command', {
    method: 'POST',
    body: { command: normalized },
  });
}

module.exports = {
  ErlcApiError,
  isConfigured,
  getServerSnapshot,
  getStatistics,
  getPlayers,
  getVehicles,
  getKillLogs,
  getJoinLogs,
  executeCommand,
};
