require('dotenv').config();

function requireEnv(name) {
  const value = process.env[name];
  if (!value || !String(value).trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return String(value).trim();
}

const config = {
  nodeEnv: process.env.NODE_ENV || 'production',
  port: Number(process.env.PORT || process.env.SERVER_PORT || 3000),
  dashboardUrl: (process.env.DASHBOARD_URL || 'https://operations.fadehost.app').replace(/\/+$/, ''),
  sessionSecret: requireEnv('SESSION_SECRET'),

  discord: {
    token: requireEnv('DISCORD_BOT_TOKEN'),
    clientId: requireEnv('DISCORD_CLIENT_ID'),
    clientSecret: requireEnv('DISCORD_CLIENT_SECRET'),
    redirectUri: requireEnv('DISCORD_REDIRECT_URI'),
    guildId: requireEnv('DISCORD_GUILD_ID'),
    autoDeployCommands: String(process.env.AUTO_DEPLOY_COMMANDS || 'true').toLowerCase() === 'true',
  },

  erlc: {
    apiKey: process.env.ERLC_API_KEY ? String(process.env.ERLC_API_KEY).trim() : '',
    globalKey: process.env.ERLC_GLOBAL_KEY ? String(process.env.ERLC_GLOBAL_KEY).trim() : '',
    baseUrl: (process.env.ERLC_BASE_URL || 'https://api.erlc.gg/v2').replace(/\/+$/, ''),
  },

  database: {
    url: requireEnv('DATABASE_URL'),
    ssl: String(process.env.DATABASE_SSL || 'false').toLowerCase() === 'true',
  },

  defaults: {
    staffLogsChannelId: process.env.DEFAULT_STAFF_LOGS_CHANNEL_ID || '1584343450696818718',
    managementRoleName: '𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭 𝐓𝐞𝐚𝐦',
    serverName: 'Toronto Roleplay',
  },
};

module.exports = config;
