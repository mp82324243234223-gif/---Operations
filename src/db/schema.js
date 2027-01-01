const { query } = require('./pool');
const config = require('../config/env');

const REQUIRED_COLUMNS = [
  ['server_config', 'embed_color'],
  ['command_config', 'allowed_role_ids'],
  ['sessions', 'host_id'],
  ['session_votes', 'session_id'],
  ['session_vote_actions', 'action_count'],
  ['moderation_cases', 'active'],
  ['staff_profiles', 'joined_staff_at'],
  ['promotions', 'new_rank'],
  ['staff_records', 'record_type'],
  ['infractions', 'active'],
  ['infraction_audit_history', 'removal_reason'],
  ['tickets', 'opener_id'],
  ['ticket_transcripts', 'transcript_text'],
  ['application_types', 'questions'],
  ['applications', 'applicant_id'],
  ['loa_requests', 'user_tag'],
  ['staff_requests', 'request_type'],
  ['feedback', 'user_tag'],
  ['suggestions', 'user_tag'],
  ['suggestion_votes', 'vote_type'],
  ['audit_logs', 'actor_id'],
];

async function dropIncompatibleLegacyTables() {
  console.log('[Database] Schema v2 check starting...');
  for (const [tableName, requiredColumn] of REQUIRED_COLUMNS) {
    const regRes = await query(
      `SELECT c.oid, n.nspname AS schema_name
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE c.oid = to_regclass($1::text)`,
      [tableName]
    );
    if (regRes.rows.length === 0) continue;

    const { oid, schema_name: schemaName } = regRes.rows[0];
    const colRes = await query(
      `SELECT 1 FROM pg_catalog.pg_attribute
       WHERE attrelid = $1::oid AND attname = $2::text AND NOT attisdropped`,
      [oid, requiredColumn]
    );

    if (colRes.rows.length === 0) {
      console.warn(`[Database] Dropping incompatible legacy table "${schemaName}"."${tableName}" (missing "${requiredColumn}")...`);
      const safeSchema = schemaName.replace(/"/g, '""');
      const safeTable = tableName.replace(/"/g, '""');
      await query(`DROP TABLE IF EXISTS "${safeSchema}"."${safeTable}" CASCADE`);
    }
  }
}

async function initDatabase() {
  await dropIncompatibleLegacyTables();

  await query(`
    CREATE TABLE IF NOT EXISTS web_sessions (
      sid VARCHAR NOT NULL PRIMARY KEY,
      sess JSON NOT NULL,
      expire TIMESTAMP(6) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_web_sessions_expire ON web_sessions (expire);

    CREATE TABLE IF NOT EXISTS server_config (
      guild_id VARCHAR(32) PRIMARY KEY,
      server_name VARCHAR(128) NOT NULL DEFAULT 'Toronto Roleplay',
      staff_logs_channel_id VARCHAR(32),
      mod_logs_channel_id VARCHAR(32),
      staff_movements_channel_id VARCHAR(32) DEFAULT '1584327497825386667',
      infraction_channel_id VARCHAR(32),
      session_channel_id VARCHAR(32),
      session_ping_role_id VARCHAR(32),
      promotion_channel_id VARCHAR(32),
      ticket_category_id VARCHAR(32),
      ticket_log_channel_id VARCHAR(32),
      ticket_support_role_id VARCHAR(32),
      ticket_prevent_duplicate BOOLEAN NOT NULL DEFAULT TRUE,
      application_submission_channel_id VARCHAR(32),
      application_review_channel_id VARCHAR(32),
      staff_request_channel_id VARCHAR(32),
      feedback_channel_id VARCHAR(32),
      suggestions_channel_id VARCHAR(32),
      management_role_id VARCHAR(32),
      management_role_name VARCHAR(128) NOT NULL DEFAULT '𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭 𝐓𝐞𝐚𝐦',
      staff_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      online_staff_role_id VARCHAR(32),
      moderator_role_id VARCHAR(32),
      administrator_role_id VARCHAR(32),
      staff_request_cooldown_seconds INTEGER NOT NULL DEFAULT 300,
      embed_color VARCHAR(16) NOT NULL DEFAULT '#1E3A8A',
      session_start_message TEXT NOT NULL DEFAULT 'A new Toronto Roleplay session has officially started! Join up and follow all server rules.',
      session_vote_message TEXT NOT NULL DEFAULT 'A session vote is now active! Click the Vote button below to cast your vote.',
      session_full_message TEXT NOT NULL DEFAULT 'Toronto Roleplay is currently FULL! Keep trying to join through the queue.',
      session_low_message TEXT NOT NULL DEFAULT 'Toronto Roleplay population is currently LOW! Come join the session and help fill the server!',
      session_shutdown_message TEXT NOT NULL DEFAULT 'This Toronto Roleplay session has ended. Thank you for roleplaying with us!',
      ticket_panel_title VARCHAR(128) NOT NULL DEFAULT 'Toronto Roleplay Support',
      ticket_panel_description TEXT NOT NULL DEFAULT 'Select a ticket category below to open a private channel with our staff team.',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE server_config ADD COLUMN IF NOT EXISTS session_ping_role_id VARCHAR(32);
    ALTER TABLE server_config ADD COLUMN IF NOT EXISTS infraction_channel_id VARCHAR(32);
    ALTER TABLE server_config ADD COLUMN IF NOT EXISTS staff_movements_channel_id VARCHAR(32) DEFAULT '1584327497825386667';

    CREATE TABLE IF NOT EXISTS command_config (
      guild_id VARCHAR(32) NOT NULL,
      command_name VARCHAR(64) NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      allowed_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (guild_id, command_name)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      host_id VARCHAR(32) NOT NULL,
      host_tag VARCHAR(128) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'active',
      channel_id VARCHAR(32) NOT NULL,
      message_id VARCHAR(32),
      vote_channel_id VARCHAR(32),
      vote_message_id VARCHAR(32),
      player_count INTEGER NOT NULL DEFAULT 0,
      max_players INTEGER NOT NULL DEFAULT 40,
      join_code VARCHAR(64),
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ,
      ended_by VARCHAR(32)
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_guild_status ON sessions (guild_id, status);

    CREATE TABLE IF NOT EXISTS session_votes (
      id SERIAL PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (session_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS session_vote_actions (
      session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      user_id VARCHAR(32) NOT NULL,
      action_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS moderation_cases (
      id SERIAL PRIMARY KEY,
      case_id VARCHAR(32) NOT NULL UNIQUE,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      moderator_id VARCHAR(32) NOT NULL,
      moderator_tag VARCHAR(128),
      action_type VARCHAR(32) NOT NULL,
      reason TEXT NOT NULL,
      duration_seconds INTEGER,
      dm_sent BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      removed_by VARCHAR(32),
      removed_reason TEXT,
      removed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mod_cases_guild_user ON moderation_cases (guild_id, user_id);

    CREATE TABLE IF NOT EXISTS staff_profiles (
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      rank VARCHAR(128) NOT NULL DEFAULT 'Staff Member',
      joined_staff_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (guild_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS promotions (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      old_rank VARCHAR(128),
      new_rank VARCHAR(128) NOT NULL,
      role_id VARCHAR(32),
      reason TEXT NOT NULL,
      promoted_by VARCHAR(32) NOT NULL,
      promoted_by_tag VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS staff_records (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      record_type VARCHAR(32) NOT NULL,
      content TEXT NOT NULL,
      created_by VARCHAR(32) NOT NULL,
      created_by_tag VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS infractions (
      id SERIAL PRIMARY KEY,
      infraction_id VARCHAR(32) NOT NULL UNIQUE,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      issued_by VARCHAR(32) NOT NULL,
      issued_by_tag VARCHAR(128),
      infraction_type VARCHAR(64) NOT NULL,
      reason TEXT NOT NULL,
      evidence TEXT,
      dm_sent BOOLEAN NOT NULL DEFAULT FALSE,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_infractions_guild_user ON infractions (guild_id, user_id);

    CREATE TABLE IF NOT EXISTS infraction_audit_history (
      id SERIAL PRIMARY KEY,
      infraction_id VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      target_user_id VARCHAR(32) NOT NULL,
      original_type VARCHAR(64) NOT NULL,
      original_reason TEXT NOT NULL,
      removed_by VARCHAR(32) NOT NULL,
      removed_by_tag VARCHAR(128),
      removal_reason TEXT NOT NULL,
      removed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id SERIAL PRIMARY KEY,
      ticket_code VARCHAR(32) NOT NULL UNIQUE,
      guild_id VARCHAR(32) NOT NULL,
      channel_id VARCHAR(32) NOT NULL,
      opener_id VARCHAR(32) NOT NULL,
      opener_tag VARCHAR(128),
      category VARCHAR(64) NOT NULL DEFAULT 'General Support',
      reason TEXT,
      status VARCHAR(32) NOT NULL DEFAULT 'open',
      claimed_by VARCHAR(32),
      claimed_by_tag VARCHAR(128),
      closed_by VARCHAR(32),
      closed_reason TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets (guild_id, status);

    CREATE TABLE IF NOT EXISTS ticket_transcripts (
      id SERIAL PRIMARY KEY,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
      ticket_code VARCHAR(32) NOT NULL,
      guild_id VARCHAR(32) NOT NULL,
      message_count INTEGER NOT NULL DEFAULT 0,
      transcript_text TEXT NOT NULL,
      transcript_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS application_types (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      name VARCHAR(100) NOT NULL,
      description TEXT NOT NULL,
      questions JSONB NOT NULL DEFAULT '[]'::jsonb,
      panel_channel_id VARCHAR(32),
      panel_message_id VARCHAR(32),
      submission_channel_id VARCHAR(32),
      review_channel_id VARCHAR(32),
      accepted_role_id VARCHAR(32),
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS applications (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      type_id INTEGER REFERENCES application_types(id) ON DELETE SET NULL,
      type_name VARCHAR(100) NOT NULL,
      applicant_id VARCHAR(32) NOT NULL,
      applicant_tag VARCHAR(128),
      answers JSONB NOT NULL DEFAULT '[]'::jsonb,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      review_channel_id VARCHAR(32),
      review_message_id VARCHAR(32),
      reviewer_id VARCHAR(32),
      reviewer_tag VARCHAR(128),
      decision_reason TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS loa_requests (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      start_date VARCHAR(64) NOT NULL,
      end_date VARCHAR(64) NOT NULL,
      reason TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      log_channel_id VARCHAR(32),
      log_message_id VARCHAR(32),
      reviewed_by VARCHAR(32),
      reviewed_by_tag VARCHAR(128),
      decision_reason TEXT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS staff_requests (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      requester_id VARCHAR(32) NOT NULL,
      requester_tag VARCHAR(128),
      request_type VARCHAR(32) NOT NULL,
      reason TEXT NOT NULL,
      location TEXT,
      pinged_role_id VARCHAR(32),
      channel_id VARCHAR(32),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      message TEXT NOT NULL,
      rating INTEGER,
      channel_id VARCHAR(32),
      message_id VARCHAR(32),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS suggestions (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      user_id VARCHAR(32) NOT NULL,
      user_tag VARCHAR(128),
      content TEXT NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      review_note TEXT,
      reviewed_by VARCHAR(32),
      channel_id VARCHAR(32),
      message_id VARCHAR(32),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS suggestion_votes (
      suggestion_id INTEGER NOT NULL REFERENCES suggestions(id) ON DELETE CASCADE,
      user_id VARCHAR(32) NOT NULL,
      vote_type VARCHAR(16) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (suggestion_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id SERIAL PRIMARY KEY,
      guild_id VARCHAR(32) NOT NULL,
      actor_id VARCHAR(32) NOT NULL,
      actor_tag VARCHAR(128),
      source VARCHAR(32) NOT NULL DEFAULT 'discord',
      action VARCHAR(128) NOT NULL,
      target_id VARCHAR(64),
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_audit_logs_guild_created ON audit_logs (guild_id, created_at DESC);
  `);

  const existingCfg = await query('SELECT 1 FROM server_config WHERE guild_id = $1::varchar', [config.discord.guildId]);
  if (existingCfg.rows.length === 0) {
    await query(
      `INSERT INTO server_config (guild_id, server_name, staff_logs_channel_id, staff_movements_channel_id, management_role_name)
       VALUES ($1::varchar, $2::varchar, $3::varchar, $4::varchar, $5::varchar)`,
      [
        config.discord.guildId,
        config.defaults.serverName,
        config.defaults.staffLogsChannelId,
        '1584327497825386667',
        config.defaults.managementRoleName,
      ]
    );
  }

  console.log('[Database] PostgreSQL schema verified and ready.');
}

module.exports = { initDatabase };
