const { query } = require('../db/pool');
const config = require('../config/env');

const DEFAULT_COMMANDS = [
  'session',
  'warn',
  'timeout',
  'kick',
  'ban',
  'unban',
  'infraction',
  'modlogs',
  'promotion',
  'staff',
  'ticket',
  'application',
  'loa',
  'request',
  'feedback',
  'suggest',
  'erlc',
  'ping',
];

const DEFAULT_STAFF_MOVEMENTS_CHANNEL_ID = '1584327497825386667';
const configCache = new Map();

async function getServerConfig(guildId = config.discord.guildId) {
  if (configCache.has(guildId)) {
    return configCache.get(guildId);
  }

  let res = await query('SELECT * FROM server_config WHERE guild_id = $1', [guildId]);
  if (res.rows.length === 0) {
    await query(
      `INSERT INTO server_config (guild_id, server_name, staff_logs_channel_id, staff_movements_channel_id, management_role_name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id) DO NOTHING`,
      [
        guildId,
        config.defaults.serverName,
        config.defaults.staffLogsChannelId,
        DEFAULT_STAFF_MOVEMENTS_CHANNEL_ID,
        config.defaults.managementRoleName,
      ]
    );
    res = await query('SELECT * FROM server_config WHERE guild_id = $1', [guildId]);
  }

  const row = res.rows[0];
  if (!row.staff_movements_channel_id) {
    row.staff_movements_channel_id = DEFAULT_STAFF_MOVEMENTS_CHANNEL_ID;
  }
  configCache.set(guildId, row);
  return row;
}

const ALLOWED_CONFIG_FIELDS = new Set([
  'server_name',
  'staff_logs_channel_id',
  'mod_logs_channel_id',
  'staff_movements_channel_id',
  'infraction_channel_id',
  'session_channel_id',
  'session_ping_role_id',
  'promotion_channel_id',
  'ticket_category_id',
  'ticket_log_channel_id',
  'ticket_support_role_id',
  'ticket_prevent_duplicate',
  'application_submission_channel_id',
  'application_review_channel_id',
  'staff_request_channel_id',
  'feedback_channel_id',
  'suggestions_channel_id',
  'management_role_id',
  'management_role_name',
  'staff_role_ids',
  'online_staff_role_id',
  'moderator_role_id',
  'administrator_role_id',
  'staff_request_cooldown_seconds',
  'embed_color',
  'session_start_message',
  'session_vote_message',
  'session_full_message',
  'session_low_message',
  'session_shutdown_message',
  'ticket_panel_title',
  'ticket_panel_description',
]);

async function updateServerConfig(guildId, updates) {
  await getServerConfig(guildId);

  const keys = Object.keys(updates).filter((k) => ALLOWED_CONFIG_FIELDS.has(k));
  if (keys.length === 0) {
    return getServerConfig(guildId);
  }

  const setClauses = [];
  const values = [guildId];

  keys.forEach((key, idx) => {
    let val = updates[key];
    if (key === 'staff_role_ids') {
      val = JSON.stringify(Array.isArray(val) ? val : []);
      setClauses.push(`${key} = $${idx + 2}::jsonb`);
    } else {
      setClauses.push(`${key} = $${idx + 2}`);
    }
    values.push(val === '' ? null : val);
  });

  setClauses.push('updated_at = NOW()');

  const sql = `
    UPDATE server_config
    SET ${setClauses.join(', ')}
    WHERE guild_id = $1
    RETURNING *
  `;
  const res = await query(sql, values);
  const row = res.rows[0];
  if (!row.staff_movements_channel_id) {
    row.staff_movements_channel_id = DEFAULT_STAFF_MOVEMENTS_CHANNEL_ID;
  }
  configCache.set(guildId, row);
  return row;
}

async function ensureCommandConfigs(guildId = config.discord.guildId) {
  for (const name of DEFAULT_COMMANDS) {
    await query(
      `INSERT INTO command_config (guild_id, command_name, enabled, allowed_role_ids)
       VALUES ($1, $2, TRUE, '[]'::jsonb)
       ON CONFLICT (guild_id, command_name) DO NOTHING`,
      [guildId, name]
    );
  }
}

async function getAllCommandConfigs(guildId = config.discord.guildId) {
  await ensureCommandConfigs(guildId);
  const res = await query(
    'SELECT * FROM command_config WHERE guild_id = $1 ORDER BY command_name ASC',
    [guildId]
  );
  return res.rows;
}

async function getCommandConfig(guildId, commandName) {
  const res = await query(
    'SELECT * FROM command_config WHERE guild_id = $1 AND command_name = $2',
    [guildId, commandName]
  );
  if (res.rows.length === 0) {
    return {
      guild_id: guildId,
      command_name: commandName,
      enabled: true,
      allowed_role_ids: [],
    };
  }
  return res.rows[0];
}

async function updateCommandConfig(guildId, commandName, { enabled, allowed_role_ids }) {
  const rolesJson = JSON.stringify(Array.isArray(allowed_role_ids) ? allowed_role_ids : []);
  const res = await query(
    `INSERT INTO command_config (guild_id, command_name, enabled, allowed_role_ids, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, NOW())
     ON CONFLICT (guild_id, command_name)
     DO UPDATE SET
       enabled = COALESCE($3, command_config.enabled),
       allowed_role_ids = COALESCE($4::jsonb, command_config.allowed_role_ids),
       updated_at = NOW()
     RETURNING *`,
    [guildId, commandName, Boolean(enabled), rolesJson]
  );
  return res.rows[0];
}

function invalidateCache(guildId) {
  if (guildId) configCache.delete(guildId);
  else configCache.clear();
}

module.exports = {
  DEFAULT_COMMANDS,
  getServerConfig,
  updateServerConfig,
  ensureCommandConfigs,
  getAllCommandConfigs,
  getCommandConfig,
  updateCommandConfig,
  invalidateCache,
};
