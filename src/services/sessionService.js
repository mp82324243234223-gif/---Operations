const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { query } = require('../db/pool');
const { getServerConfig } = require('./configService');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('./auditService');
const { brandEmbed } = require('../bot/utils/embeds');
const erlcApi = require('./erlcApi');

const activeTimers = new Map();

async function getActiveSession(guildId) {
  const res = await query(
    `SELECT * FROM sessions
     WHERE guild_id = $1 AND status IN ('voting', 'active', 'full', 'low')
     ORDER BY started_at DESC
     LIMIT 1`,
    [guildId]
  );
  return res.rows[0] || null;
}

async function getSessionById(sessionId) {
  const res = await query('SELECT * FROM sessions WHERE id = $1', [sessionId]);
  return res.rows[0] || null;
}

async function getSessionVoteCount(sessionId) {
  const res = await query('SELECT COUNT(*)::int AS total FROM session_votes WHERE session_id = $1', [sessionId]);
  return res.rows[0]?.total || 0;
}

async function fetchLivePlayerMetrics() {
  if (!erlcApi.isConfigured()) {
    return { available: false, players: null, maxPlayers: null, joinKey: null, note: 'ER:LC API key not configured' };
  }
  try {
    const stats = await erlcApi.getStatistics();
    return {
      available: true,
      players: typeof stats.CurrentPlayers === 'number' ? stats.CurrentPlayers : 0,
      maxPlayers: typeof stats.MaxPlayers === 'number' ? stats.MaxPlayers : 40,
      joinKey: stats.JoinKey || null,
      serverName: stats.Name || 'Toronto Roleplay',
      note: null,
    };
  } catch (err) {
    return {
      available: false,
      players: null,
      maxPlayers: null,
      joinKey: null,
      note: err.message,
    };
  }
}

function buildSessionEmbed(session, serverConfig, metrics) {
  const statusLabels = {
    voting: '🗳️ Voting Open',
    active: '🟢 Session Active',
    full: '🔴 Server Full',
    low: '🟡 Low Population',
    ended: '⚫ Session Ended',
  };
  const statusColors = {
    voting: serverConfig.embed_color || '#1E3A8A',
    active: serverConfig.embed_color || '#1E3A8A',
    full: '#DC2626',
    low: '#D97706',
    ended: '#475569',
  };

  let playerDisplay = 'Unavailable (ER:LC offline/unreachable)';
  if (metrics && metrics.available && metrics.players !== null) {
    playerDisplay = `**${metrics.players} / ${metrics.maxPlayers}**`;
  } else if (session.status === 'ended') {
    playerDisplay = `Final recorded: **${session.player_count ?? 0} / ${session.max_players ?? 40}**`;
  }

  const description =
    session.status === 'ended'
      ? serverConfig.session_shutdown_message
      : serverConfig.session_start_message;

  const fields = [
    { name: 'Status', value: statusLabels[session.status] || session.status, inline: true },
    { name: 'Host', value: `<@${session.host_id}>`, inline: true },
    { name: 'Live Players', value: playerDisplay, inline: true },
    { name: 'Session ID', value: `#${session.id}`, inline: true },
    { name: 'Started', value: `<t:${Math.floor(new Date(session.started_at).getTime() / 1000)}:R>`, inline: true },
  ];

  if (metrics?.joinKey && session.status !== 'ended') {
    fields.push({ name: 'ER:LC Join Code', value: `\`${metrics.joinKey}\``, inline: true });
  }
  if (metrics && !metrics.available && metrics.note && session.status !== 'ended') {
    fields.push({ name: 'ER:LC API Status', value: metrics.note, inline: false });
  }

  return brandEmbed({
    title: `${serverConfig.server_name || 'Toronto Roleplay'} • Session Status`,
    description,
    color: statusColors[session.status] || '#1E3A8A',
    fields,
  });
}

function buildVoteEmbed(session, serverConfig, voteCount, closed = false) {
  return brandEmbed({
    title: closed
      ? `${serverConfig.server_name || 'Toronto Roleplay'} • Session Vote Closed`
      : `${serverConfig.server_name || 'Toronto Roleplay'} • Session Vote`,
    description: closed
      ? 'Voting for this session has closed.'
      : serverConfig.session_vote_message,
    color: closed ? '#475569' : serverConfig.embed_color || '#1E3A8A',
    fields: [
      { name: 'Session ID', value: `#${session.id}`, inline: true },
      { name: 'Total Votes', value: `**${voteCount}**`, inline: true },
      { name: 'Rule', value: '1st click adds vote • 2nd click removes vote (max 5 vote actions per user)', inline: false },
    ],
  });
}

function buildVoteComponents(sessionId, disabled = false) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`session:vote:${sessionId}`)
        .setLabel(disabled ? 'Voting Closed' : 'Vote')
        .setEmoji('🗳️')
        .setStyle(disabled ? ButtonStyle.Secondary : ButtonStyle.Primary)
        .setDisabled(disabled)
    ),
  ];
}

function stopSessionUpdater(guildId) {
  const existing = activeTimers.get(guildId);
  if (existing) {
    clearInterval(existing);
    activeTimers.delete(guildId);
  }
}

function startSessionUpdater(client, guildId, sessionId) {
  stopSessionUpdater(guildId);

  const timer = setInterval(async () => {
    try {
      const session = await getSessionById(sessionId);
      if (!session || session.status === 'ended' || session.status === 'voting') {
        stopSessionUpdater(guildId);
        return;
      }

      const metrics = await fetchLivePlayerMetrics();
      if (metrics.available && metrics.players !== null) {
        await query(
          'UPDATE sessions SET player_count = $1, max_players = $2, join_code = COALESCE($3, join_code) WHERE id = $4',
          [metrics.players, metrics.maxPlayers, metrics.joinKey, sessionId]
        );
        session.player_count = metrics.players;
        session.max_players = metrics.maxPlayers;
        if (metrics.joinKey) session.join_code = metrics.joinKey;
      }

      if (client.isReady() && session.channel_id && session.message_id) {
        const channel = await client.channels.fetch(session.channel_id).catch(() => null);
        if (channel && channel.isTextBased()) {
          const msg = await channel.messages.fetch(session.message_id).catch(() => null);
          if (msg) {
            const cfg = await getServerConfig(guildId);
            await msg.edit({ embeds: [buildSessionEmbed(session, cfg, metrics)] }).catch(() => null);
          }
        }
      }
    } catch (err) {
      console.error(`[SessionUpdater] Error updating session #${sessionId}:`, err.message);
    }
  }, 30000);

  activeTimers.set(guildId, timer);
}

async function restoreActiveSessionUpdaters(client) {
  const res = await query(`SELECT id, guild_id FROM sessions WHERE status IN ('active', 'full', 'low')`);
  for (const row of res.rows) {
    startSessionUpdater(client, row.guild_id, row.id);
  }
  if (res.rows.length > 0) {
    console.log(`[SessionService] Restored ${res.rows.length} active session 30s updater(s).`);
  }
}

async function createVoteAnnouncement({ client, guildId, channelId, actorId, actorTag, source = 'discord' }) {
  const existing = await getActiveSession(guildId);
  if (existing) {
    if (existing.status === 'voting') {
      throw new Error(`A session vote (#${existing.id}) is already open. Use /session start to start it or /session shutdown to cancel it.`);
    }
    throw new Error(`An active session (#${existing.id}) is already running. Shut it down before starting a new vote.`);
  }

  const cfg = await getServerConfig(guildId);
  const targetChannelId = channelId || cfg.session_channel_id;
  if (!targetChannelId) {
    throw new Error('No session channel provided or configured in Server Configuration.');
  }

  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    throw new Error('Target vote channel could not be found.');
  }

  const insertRes = await query(
    `INSERT INTO sessions (guild_id, host_id, host_tag, status, channel_id, vote_channel_id, player_count, max_players)
     VALUES ($1, $2, $3, 'voting', $4, $4, 0, 40)
     RETURNING *`,
    [guildId, actorId, actorTag, targetChannelId]
  );
  const session = insertRes.rows[0];

  const voteCount = 0;
  const embed = buildVoteEmbed(session, cfg, voteCount, false);
  const pingContent = cfg.session_ping_role_id ? `<@&${cfg.session_ping_role_id}>` : undefined;

  const msg = await channel.send({
    content: pingContent,
    embeds: [embed],
    components: buildVoteComponents(session.id, false),
  });

  await query('UPDATE sessions SET vote_message_id = $1 WHERE id = $2', [msg.id, session.id]);
  session.vote_message_id = msg.id;

  await logAudit({
    guildId,
    actorId,
    actorTag,
    source,
    action: 'SESSION_VOTE_POSTED',
    targetId: String(session.id),
    details: { channelId: targetChannelId, messageId: msg.id },
  });

  return { session, message: msg, voteCount };
}

async function startSession({ client, guildId, channelId, hostId, hostTag, source = 'discord' }) {
  const existing = await getActiveSession(guildId);
  if (!existing) {
    throw new Error('No session vote found. You must run /session vote before starting a session.');
  }
  if (existing.status !== 'voting') {
    throw new Error(`An active session (#${existing.id}) is already running. Shut it down before starting a new one.`);
  }

  const cfg = await getServerConfig(guildId);
  const targetChannelId = channelId || cfg.session_channel_id || existing.channel_id;
  if (!targetChannelId) {
    throw new Error('No session channel provided or configured in Server Configuration.');
  }

  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    throw new Error('Configured session channel could not be found or is not a text channel.');
  }

  const metrics = await fetchLivePlayerMetrics();

  const updateRes = await query(
    `UPDATE sessions
     SET host_id = $1,
         host_tag = $2,
         status = 'active',
         channel_id = $3,
         player_count = $4,
         max_players = $5,
         join_code = $6,
         started_at = NOW()
     WHERE id = $7
     RETURNING *`,
    [
      hostId,
      hostTag,
      targetChannelId,
      metrics.available && metrics.players !== null ? metrics.players : 0,
      metrics.available && metrics.maxPlayers !== null ? metrics.maxPlayers : 40,
      metrics.joinKey || null,
      existing.id,
    ]
  );

  const session = updateRes.rows[0];
  const embed = buildSessionEmbed(session, cfg, metrics);

  // Ping Session Ping role AND everyone who voted
  const rolePing = cfg.session_ping_role_id ? `<@&${cfg.session_ping_role_id}>` : '';
  const votersRes = await query('SELECT user_id FROM session_votes WHERE session_id = $1', [session.id]);
  const voterIds = votersRes.rows.map((r) => r.user_id);

  const contentParts = [];
  if (rolePing) contentParts.push(rolePing);
  if (voterIds.length > 0) {
    const mentions = [];
    let len = (rolePing ? rolePing.length + 1 : 0) + 12;
    for (const uid of voterIds) {
      const tag = `<@${uid}> `;
      if (len + tag.length > 1950) break;
      mentions.push(`<@${uid}>`);
      len += tag.length;
    }
    if (mentions.length > 0) {
      contentParts.push(`**Voters:** ${mentions.join(' ')}`);
    }
  }
  const startContent = contentParts.join('\n');

  const sentMsg = await channel.send({
    content: startContent || undefined,
    embeds: [embed],
  });

  await query('UPDATE sessions SET message_id = $1 WHERE id = $2', [sentMsg.id, session.id]);
  session.message_id = sentMsg.id;

  startSessionUpdater(client, guildId, session.id);

  await logAudit({
    guildId,
    actorId: hostId,
    actorTag: hostTag,
    source,
    action: 'SESSION_START',
    targetId: String(session.id),
    details: { channelId: targetChannelId, voterCount: voterIds.length, metrics },
  });

  await sendChannelLog(
    client,
    guildId,
    'staff_logs_channel_id',
    buildSimpleLogEmbed({
      title: 'Session Started',
      description: `Session **#${session.id}** started by <@${hostId}> in <#${targetChannelId}> (${voterIds.length} voter(s) pinged).`,
      color: '#16A34A',
    })
  );

  return { session, metrics };
}

async function toggleSessionVote({ client, guildId, sessionId, userId, userTag }) {
  const session = await getSessionById(sessionId);
  if (!session || session.status === 'ended') {
    throw new Error('Voting is closed because this session has ended.');
  }

  const actionsRes = await query(
    'SELECT action_count FROM session_vote_actions WHERE session_id = $1 AND user_id = $2',
    [sessionId, userId]
  );
  const actionCount = actionsRes.rows[0]?.action_count || 0;
  if (actionCount >= 5) {
    throw new Error('You have reached the maximum of 5 vote actions for this session.');
  }

  const existingVote = await query(
    'SELECT id FROM session_votes WHERE session_id = $1 AND user_id = $2',
    [sessionId, userId]
  );

  let added = false;
  if (existingVote.rows.length > 0) {
    await query('DELETE FROM session_votes WHERE session_id = $1 AND user_id = $2', [sessionId, userId]);
    added = false;
  } else {
    await query(
      `INSERT INTO session_votes (session_id, guild_id, user_id, user_tag)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (session_id, user_id) DO NOTHING`,
      [sessionId, guildId, userId, userTag]
    );
    added = true;
  }

  await query(
    `INSERT INTO session_vote_actions (session_id, user_id, action_count)
     VALUES ($1, $2, 1)
     ON CONFLICT (session_id, user_id)
     DO UPDATE SET action_count = session_vote_actions.action_count + 1`,
    [sessionId, userId]
  );

  const voteCount = await getSessionVoteCount(sessionId);

  if (client.isReady() && session.vote_channel_id && session.vote_message_id) {
    const channel = await client.channels.fetch(session.vote_channel_id).catch(() => null);
    if (channel && channel.isTextBased()) {
      const msg = await channel.messages.fetch(session.vote_message_id).catch(() => null);
      if (msg) {
        const cfg = await getServerConfig(guildId);
        await msg
          .edit({
            embeds: [buildVoteEmbed(session, cfg, voteCount, false)],
            components: buildVoteComponents(session.id, false),
          })
          .catch(() => null);
      }
    }
  }

  return {
    added,
    voteCount,
    remainingActions: Math.max(0, 5 - (actionCount + 1)),
  };
}

async function announceSessionFull({ client, guildId, channelId, actorId, actorTag, source = 'discord' }) {
  const session = await getActiveSession(guildId);
  if (!session || session.status === 'voting') {
    throw new Error('There is no started session to mark as full. Run /session start first.');
  }

  const cfg = await getServerConfig(guildId);
  const metrics = await fetchLivePlayerMetrics();
  const targetChannelId = channelId || session.channel_id || cfg.session_channel_id;
  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    throw new Error('Target channel could not be found.');
  }

  await query(
    `UPDATE sessions SET status = 'full', player_count = COALESCE($1, player_count), max_players = COALESCE($2, max_players) WHERE id = $3`,
    [metrics.players, metrics.maxPlayers, session.id]
  );
  session.status = 'full';

  const capacityText =
    metrics.available && metrics.players !== null
      ? `**${metrics.players} / ${metrics.maxPlayers}**`
      : 'Unavailable (ER:LC API offline/unreachable)';

  const embed = brandEmbed({
    title: `${cfg.server_name || 'Toronto Roleplay'} • Server Full`,
    description: cfg.session_full_message,
    color: '#DC2626',
    fields: [
      { name: 'Player Count / Capacity', value: capacityText, inline: true },
      { name: 'Session ID', value: `#${session.id}`, inline: true },
    ],
  });

  await channel.send({ embeds: [embed] });

  if (session.message_id) {
    const sessCh = await client.channels.fetch(session.channel_id).catch(() => null);
    const sessMsg = sessCh ? await sessCh.messages.fetch(session.message_id).catch(() => null) : null;
    if (sessMsg) await sessMsg.edit({ embeds: [buildSessionEmbed(session, cfg, metrics)] }).catch(() => null);
  }

  await logAudit({
    guildId,
    actorId,
    actorTag,
    source,
    action: 'SESSION_FULL',
    targetId: String(session.id),
    details: { capacityText },
  });

  return { session, metrics };
}

async function announceSessionLow({ client, guildId, channelId, actorId, actorTag, source = 'discord' }) {
  const session = await getActiveSession(guildId);
  if (!session || session.status === 'voting') {
    throw new Error('There is no started session to mark as low population. Run /session start first.');
  }

  const cfg = await getServerConfig(guildId);
  const metrics = await fetchLivePlayerMetrics();
  const targetChannelId = channelId || session.channel_id || cfg.session_channel_id;
  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    throw new Error('Target channel could not be found.');
  }

  await query(`UPDATE sessions SET status = 'low' WHERE id = $1`, [session.id]);
  session.status = 'low';

  const capacityText =
    metrics.available && metrics.players !== null
      ? `**${metrics.players} / ${metrics.maxPlayers}**`
      : 'Unavailable (ER:LC API offline/unreachable)';

  const embed = brandEmbed({
    title: `${cfg.server_name || 'Toronto Roleplay'} • Low Population`,
    description: cfg.session_low_message,
    color: '#D97706',
    fields: [
      { name: 'Current Players', value: capacityText, inline: true },
      { name: 'Session ID', value: `#${session.id}`, inline: true },
    ],
  });

  const pingContent = cfg.session_ping_role_id ? `<@&${cfg.session_ping_role_id}>` : undefined;
  await channel.send({ content: pingContent, embeds: [embed] });

  if (session.message_id) {
    const sessCh = await client.channels.fetch(session.channel_id).catch(() => null);
    const sessMsg = sessCh ? await sessCh.messages.fetch(session.message_id).catch(() => null) : null;
    if (sessMsg) await sessMsg.edit({ embeds: [buildSessionEmbed(session, cfg, metrics)] }).catch(() => null);
  }

  await logAudit({
    guildId,
    actorId,
    actorTag,
    source,
    action: 'SESSION_LOW',
    targetId: String(session.id),
    details: { capacityText, pingedRoleId: cfg.session_ping_role_id || null },
  });

  return { session, metrics };
}

async function shutdownSession({ client, guildId, endedBy, endedByTag, source = 'discord' }) {
  const session = await getActiveSession(guildId);
  if (!session) {
    throw new Error('There is no active session or open vote to shut down.');
  }

  stopSessionUpdater(guildId);

  const res = await query(
    `UPDATE sessions SET status = 'ended', ended_at = NOW(), ended_by = $1 WHERE id = $2 RETURNING *`,
    [endedBy, session.id]
  );
  const endedSession = res.rows[0];
  const cfg = await getServerConfig(guildId);

  if (client.isReady() && endedSession.channel_id && endedSession.message_id) {
    const ch = await client.channels.fetch(endedSession.channel_id).catch(() => null);
    if (ch && ch.isTextBased()) {
      const msg = await ch.messages.fetch(endedSession.message_id).catch(() => null);
      if (msg) {
        await msg.edit({ embeds: [buildSessionEmbed(endedSession, cfg, null)] }).catch(() => null);
      }
      await ch
        .send({
          embeds: [
            brandEmbed({
              title: `${cfg.server_name || 'Toronto Roleplay'} • Session Shutdown`,
              description: cfg.session_shutdown_message,
              color: '#475569',
              fields: [
                { name: 'Session ID', value: `#${endedSession.id}`, inline: true },
                { name: 'Ended By', value: `<@${endedBy}>`, inline: true },
              ],
            }),
          ],
        })
        .catch(() => null);
    }
  }

  if (client.isReady() && endedSession.vote_channel_id && endedSession.vote_message_id) {
    const voteCh = await client.channels.fetch(endedSession.vote_channel_id).catch(() => null);
    if (voteCh && voteCh.isTextBased()) {
      const voteMsg = await voteCh.messages.fetch(endedSession.vote_message_id).catch(() => null);
      if (voteMsg) {
        const voteCount = await getSessionVoteCount(endedSession.id);
        await voteMsg
          .edit({
            embeds: [buildVoteEmbed(endedSession, cfg, voteCount, true)],
            components: buildVoteComponents(endedSession.id, true),
          })
          .catch(() => null);
      }
    }
  }

  await logAudit({
    guildId,
    actorId: endedBy,
    actorTag: endedByTag,
    source,
    action: 'SESSION_SHUTDOWN',
    targetId: String(endedSession.id),
  });

  await sendChannelLog(
    client,
    guildId,
    'staff_logs_channel_id',
    buildSimpleLogEmbed({
      title: 'Session Ended',
      description: `Session **#${endedSession.id}** was shut down by <@${endedBy}>.`,
      color: '#475569',
    })
  );

  return endedSession;
}

module.exports = {
  getActiveSession,
  getSessionById,
  getSessionVoteCount,
  fetchLivePlayerMetrics,
  startSession,
  createVoteAnnouncement,
  toggleSessionVote,
  announceSessionFull,
  announceSessionLow,
  shutdownSession,
  restoreActiveSessionUpdaters,
};
