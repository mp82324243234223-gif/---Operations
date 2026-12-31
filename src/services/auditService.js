const { query } = require('../db/pool');
const { getServerConfig } = require('./configService');
const { EmbedBuilder } = require('discord.js');

async function logAudit({
  guildId,
  actorId,
  actorTag = 'Unknown',
  source = 'discord',
  action,
  targetId = null,
  details = {},
}) {
  try {
    await query(
      `INSERT INTO audit_logs (guild_id, actor_id, actor_tag, source, action, target_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [guildId, String(actorId), actorTag, source, action, targetId ? String(targetId) : null, JSON.stringify(details)]
    );
  } catch (err) {
    console.error('[AuditService] Failed to insert audit log:', err.message);
  }
}

async function getAuditLogs(guildId, { limit = 50, offset = 0, source = null, search = null } = {}) {
  const params = [guildId];
  const where = ['guild_id = $1'];

  if (source) {
    params.push(source);
    where.push(`source = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(`(action ILIKE $${params.length} OR actor_tag ILIKE $${params.length} OR COALESCE(target_id, '') ILIKE $${params.length})`);
  }

  params.push(Math.min(Number(limit) || 50, 200));
  params.push(Number(offset) || 0);

  const res = await query(
    `SELECT * FROM audit_logs
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return res.rows;
}

async function sendChannelLog(client, guildId, channelKey, embed, content = null) {
  try {
    if (!client || !client.isReady()) return null;
    const cfg = await getServerConfig(guildId);
    const channelId = cfg[channelKey] || cfg.staff_logs_channel_id;
    if (!channelId) return null;

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) return null;

    const payload = { embeds: [embed] };
    if (content) payload.content = content;
    return await channel.send(payload);
  } catch (err) {
    console.error(`[AuditService] Failed sending channel log (${channelKey}):`, err.message);
    return null;
  }
}

function buildSimpleLogEmbed({ title, description, color = '#1E3A8A', fields = [], footer = 'Toronto Roleplay • OPERATIONS' }) {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setTimestamp();
  if (description) embed.setDescription(description);
  if (fields.length > 0) embed.addFields(fields);
  embed.setFooter({ text: footer });
  return embed;
}

module.exports = {
  logAudit,
  getAuditLogs,
  sendChannelLog,
  buildSimpleLogEmbed,
};
