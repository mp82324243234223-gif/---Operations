const express = require('express');
const { query } = require('../../db/pool');
const config = require('../../config/env');
const {
  getServerConfig,
  updateServerConfig,
  getAllCommandConfigs,
  updateCommandConfig,
} = require('../../services/configService');
const { getAuditLogs, logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const erlcApi = require('../../services/erlcApi');
const sessionService = require('../../services/sessionService');
const staffService = require('../../services/staffService');
const ticketService = require('../../services/ticketService');
const { reviewApplication } = require('../../bot/commands/application');
const { reviewLoaRequest } = require('../../bot/commands/loa');
const { reviewSuggestion } = require('../../bot/commands/suggest');

function createApiRouter(client, auth) {
  const router = express.Router();
  const guildId = config.discord.guildId;
  const { requireAuth, requireManagement } = auth;

  router.use(requireAuth);

  // 1. OVERVIEW
  router.get('/overview', async (req, res) => {
    try {
      const [
        activeSession,
        openTickets,
        pendingApps,
        pendingLoas,
        totalModCases,
        activeInfractions,
        recentAudit,
      ] = await Promise.all([
        sessionService.getActiveSession(guildId),
        query(`SELECT COUNT(*)::int AS c FROM tickets WHERE guild_id = $1 AND status = 'open'`, [guildId]),
        query(`SELECT COUNT(*)::int AS c FROM applications WHERE guild_id = $1 AND status = 'pending'`, [guildId]),
        query(`SELECT COUNT(*)::int AS c FROM loa_requests WHERE guild_id = $1 AND status = 'pending'`, [guildId]),
        query(`SELECT COUNT(*)::int AS c FROM moderation_cases WHERE guild_id = $1 AND active = TRUE`, [guildId]),
        query(`SELECT COUNT(*)::int AS c FROM infractions WHERE guild_id = $1 AND active = TRUE`, [guildId]),
        getAuditLogs(guildId, { limit: 8 }),
      ]);

      let erlc = { configured: erlcApi.isConfigured(), online: false, currentPlayers: null, maxPlayers: null, error: null };
      if (erlcApi.isConfigured()) {
        try {
          const stats = await erlcApi.getStatistics();
          erlc = {
            configured: true,
            online: true,
            serverName: stats.Name,
            currentPlayers: stats.CurrentPlayers ?? 0,
            maxPlayers: stats.MaxPlayers ?? 40,
            joinKey: stats.JoinKey || null,
          };
        } catch (err) {
          erlc.error = err.message;
        }
      }

      res.json({
        botOnline: client.isReady(),
        botTag: client.user?.tag || 'Offline',
        activeSession,
        stats: {
          openTickets: openTickets.rows[0].c,
          pendingApplications: pendingApps.rows[0].c,
          pendingLoas: pendingLoas.rows[0].c,
          activeModCases: totalModCases.rows[0].c,
          activeInfractions: activeInfractions.rows[0].c,
        },
        erlc,
        recentAudit,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 2. BOT STATUS + GUILD METADATA
  router.get('/bot-status', async (req, res) => {
    try {
      const guild = client.isReady() ? await client.guilds.fetch(guildId).catch(() => null) : null;
      let channels = [];
      let roles = [];

      if (guild) {
        const chMap = await guild.channels.fetch().catch(() => new Map());
        channels = [...chMap.values()]
          .filter((c) => c && (c.isTextBased() || c.type === 4))
          .map((c) => ({ id: c.id, name: c.name, type: c.type }))
          .sort((a, b) => a.name.localeCompare(b.name));

        const rMap = await guild.roles.fetch().catch(() => new Map());
        roles = [...rMap.values()]
          .filter((r) => r && r.id !== guild.id)
          .sort((a, b) => b.position - a.position)
          .map((r) => ({ id: r.id, name: r.name, color: r.hexColor }));
      }

      let dbOk = true;
      try {
        await query('SELECT 1');
      } catch {
        dbOk = false;
      }

      res.json({
        online: client.isReady(),
        tag: client.user?.tag || 'Disconnected',
        userId: client.user?.id || null,
        wsPing: client.isReady() ? Math.round(client.ws.ping) : null,
        uptimeSeconds: Math.floor(process.uptime()),
        guildName: guild?.name || 'Toronto Roleplay',
        memberCount: guild?.memberCount || 0,
        databaseConnected: dbOk,
        channels,
        roles,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 3. LIVE ER:LC DATA & COMMANDS
  router.get('/erlc/live', async (req, res) => {
    if (!erlcApi.isConfigured()) {
      return res.json({ configured: false, error: 'ERLC_API_KEY is not configured in environment variables.' });
    }
    try {
      const snapshot = await erlcApi.getServerSnapshot({ Players: true, Vehicles: true, Queue: true });
      res.json({
        configured: true,
        online: true,
        name: snapshot.Name,
        currentPlayers: snapshot.CurrentPlayers ?? 0,
        maxPlayers: snapshot.MaxPlayers ?? 40,
        joinKey: snapshot.JoinKey || null,
        accVerifiedReq: snapshot.AccVerifiedReq || null,
        teamBalance: snapshot.TeamBalance ?? null,
        players: Array.isArray(snapshot.Players) ? snapshot.Players : [],
        vehicles: Array.isArray(snapshot.Vehicles) ? snapshot.Vehicles : [],
        queue: Array.isArray(snapshot.Queue) ? snapshot.Queue : [],
      });
    } catch (err) {
      res.json({ configured: true, online: false, error: err.message });
    }
  });

  router.post('/erlc/command', requireManagement, async (req, res) => {
    try {
      const { command } = req.body;
      await erlcApi.executeCommand(command);
      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'ERLC_REMOTE_COMMAND',
        details: { command },
      });
      res.json({ ok: true, message: 'Command dispatched to ER:LC server.' });
    } catch (err) {
      res.status(err.status || 400).json({ error: err.message });
    }
  });

  // 4. SESSION MANAGEMENT
  router.get('/sessions', async (req, res) => {
    try {
      const [active, history] = await Promise.all([
        sessionService.getActiveSession(guildId),
        query(
          `SELECT s.*,
             (SELECT COUNT(*)::int FROM session_votes v WHERE v.session_id = s.id) AS vote_count
           FROM sessions s
           WHERE s.guild_id = $1
           ORDER BY s.started_at DESC
           LIMIT 20`,
          [guildId]
        ),
      ]);
      let activeVoteCount = 0;
      if (active) activeVoteCount = await sessionService.getSessionVoteCount(active.id);
      res.json({ active: active ? { ...active, vote_count: activeVoteCount } : null, history: history.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/sessions/start', requireManagement, async (req, res) => {
    try {
      const { channelId } = req.body || {};
      const result = await sessionService.startSession({
        client,
        guildId,
        channelId,
        hostId: req.session.user.id,
        hostTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, session: result.session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/sessions/vote', requireManagement, async (req, res) => {
    try {
      const { channelId } = req.body || {};
      const result = await sessionService.createVoteAnnouncement({
        client,
        guildId,
        channelId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, sessionId: result.session.id });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/sessions/full', requireManagement, async (req, res) => {
    try {
      const { channelId } = req.body || {};
      const result = await sessionService.announceSessionFull({
        client,
        guildId,
        channelId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, session: result.session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/sessions/low', requireManagement, async (req, res) => {
    try {
      const { channelId } = req.body || {};
      const result = await sessionService.announceSessionLow({
        client,
        guildId,
        channelId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, session: result.session });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/sessions/shutdown', requireManagement, async (req, res) => {
    try {
      const ended = await sessionService.shutdownSession({
        client,
        guildId,
        endedBy: req.session.user.id,
        endedByTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, session: ended });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 5. COMMAND CONFIGURATION
  router.get('/commands', async (req, res) => {
    try {
      const commands = await getAllCommandConfigs(guildId);
      res.json({ commands });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/commands/:name', requireManagement, async (req, res) => {
    try {
      const { enabled, allowed_role_ids } = req.body;
      const updated = await updateCommandConfig(guildId, req.params.name, {
        enabled: enabled !== undefined ? Boolean(enabled) : true,
        allowed_role_ids: Array.isArray(allowed_role_ids) ? allowed_role_ids : [],
      });
      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'COMMAND_CONFIG_UPDATE',
        targetId: req.params.name,
        details: { enabled: updated.enabled, allowed_role_ids: updated.allowed_role_ids },
      });
      res.json({ ok: true, command: updated });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 6. MODERATION RECORDS
  router.get('/moderation', async (req, res) => {
    try {
      const cases = await query(
        `SELECT * FROM moderation_cases WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [guildId]
      );
      const stats = await query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE active = TRUE)::int AS active_total,
           COUNT(*) FILTER (WHERE action_type = 'warn' AND active = TRUE)::int AS warns,
           COUNT(*) FILTER (WHERE action_type = 'timeout' AND active = TRUE)::int AS timeouts,
           COUNT(*) FILTER (WHERE action_type = 'kick' AND active = TRUE)::int AS kicks,
           COUNT(*) FILTER (WHERE action_type = 'ban' AND active = TRUE)::int AS bans
         FROM moderation_cases WHERE guild_id = $1`,
        [guildId]
      );
      res.json({ cases: cases.rows, stats: stats.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/moderation/:caseId/remove', requireManagement, async (req, res) => {
    try {
      const { reason } = req.body;
      const result = await query(
        `UPDATE moderation_cases
         SET active = FALSE, removed_by = $1, removed_reason = $2, removed_at = NOW()
         WHERE guild_id = $3 AND case_id = $4 AND active = TRUE
         RETURNING *`,
        [req.session.user.id, reason || 'Removed via dashboard', guildId, req.params.caseId]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Active case not found.' });
      }
      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'MODLOG_REMOVE',
        targetId: req.params.caseId,
        details: { reason },
      });
      res.json({ ok: true, case: result.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 7. INFRACTIONS
  router.get('/infractions', async (req, res) => {
    try {
      const [infractions, history] = await Promise.all([
        query(`SELECT * FROM infractions WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [guildId]),
        query(`SELECT * FROM infraction_audit_history WHERE guild_id = $1 ORDER BY removed_at DESC LIMIT 50`, [guildId]),
      ]);
      res.json({ infractions: infractions.rows, auditHistory: history.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/infractions', requireManagement, async (req, res) => {
    try {
      const { userId, infractionType, reason, evidence } = req.body;
      if (!userId || !infractionType || !reason) {
        return res.status(400).json({ error: 'userId, infractionType, and reason are required.' });
      }

      const idRes = await query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM infractions`);
      const infractionId = `INF-${String(idRes.rows[0].next_id).padStart(4, '0')}`;

      let userTag = userId;
      let dmSent = false;
      if (client.isReady()) {
        const u = await client.users.fetch(userId).catch(() => null);
        if (u) {
          userTag = u.tag;
          await u
            .send(`You received a staff infraction (**${infractionId}** - ${infractionType}) in Toronto Roleplay. Reason: ${reason}`)
            .then(() => { dmSent = true; })
            .catch(() => {});
        }
      }

      await staffService.ensureStaffProfile(guildId, userId, userTag);
      const inserted = await query(
        `INSERT INTO infractions (infraction_id, guild_id, user_id, user_tag, issued_by, issued_by_tag, infraction_type, reason, evidence, dm_sent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [infractionId, guildId, userId, userTag, req.session.user.id, req.session.user.tag, infractionType, reason, evidence || 'None', dmSent]
      );

      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'INFRACTION_ISSUE',
        targetId: infractionId,
        details: { userId, infractionType, reason },
      });

      await sendChannelLog(
        client,
        guildId,
        'staff_movements_channel_id',
        buildSimpleLogEmbed({
          title: `Staff Infraction Issued • ${infractionId}`,
          color: '#DC2626',
          fields: [
            { name: 'Staff Member', value: `<@${userId}> (${userTag})`, inline: true },
            { name: 'Type', value: infractionType, inline: true },
            { name: 'Issued By', value: `<@${req.session.user.id}>`, inline: true },
            { name: 'Reason', value: reason, inline: false },
            { name: 'Evidence', value: evidence || 'None provided', inline: false },
          ],
        })
      );

      res.json({ ok: true, infraction: inserted.rows[0] });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/infractions/:infractionId/remove', requireManagement, async (req, res) => {
    try {
      const { reason } = req.body;
      const existing = await query(`SELECT * FROM infractions WHERE guild_id = $1 AND infraction_id = $2`, [
        guildId,
        req.params.infractionId,
      ]);
      if (existing.rows.length === 0 || !existing.rows[0].active) {
        return res.status(404).json({ error: 'Active infraction not found.' });
      }
      const inf = existing.rows[0];
      await query(`UPDATE infractions SET active = FALSE WHERE id = $1`, [inf.id]);
      await query(
        `INSERT INTO infraction_audit_history (infraction_id, guild_id, target_user_id, original_type, original_reason, removed_by, removed_by_tag, removal_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [inf.infraction_id, guildId, inf.user_id, inf.infraction_type, inf.reason, req.session.user.id, req.session.user.tag, reason || 'Removed via dashboard']
      );
      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'INFRACTION_REMOVE',
        targetId: inf.infraction_id,
        details: { reason },
      });

      await sendChannelLog(
        client,
        guildId,
        'staff_movements_channel_id',
        buildSimpleLogEmbed({
          title: `Staff Infraction Removed • ${inf.infraction_id}`,
          color: '#16A34A',
          fields: [
            { name: 'Staff Member', value: `<@${inf.user_id}>`, inline: true },
            { name: 'Removed By', value: `<@${req.session.user.id}>`, inline: true },
            { name: 'Removal Reason', value: reason || 'Removed via dashboard', inline: false },
          ],
        })
      );

      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 8. STAFF MANAGEMENT
  router.get('/staff', async (req, res) => {
    try {
      const [profiles, promotions, records] = await Promise.all([
        query(`SELECT * FROM staff_profiles WHERE guild_id = $1 ORDER BY updated_at DESC`, [guildId]),
        query(`SELECT * FROM promotions WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 50`, [guildId]),
        query(`SELECT * FROM staff_records WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 50`, [guildId]),
      ]);
      res.json({ profiles: profiles.rows, promotions: promotions.rows, records: records.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/staff/promote', requireManagement, async (req, res) => {
    try {
      const { userId, newRank, reason, roleId } = req.body;
      if (!userId || !newRank || !reason) {
        return res.status(400).json({ error: 'userId, newRank, and reason are required.' });
      }
      const userObj = client.isReady() ? await client.users.fetch(userId).catch(() => null) : null;
      const targetUser = userObj || { id: userId, tag: userId };

      const result = await staffService.promoteStaff({
        client,
        guildId,
        targetUser,
        newRank,
        reason,
        roleId: roleId || null,
        promoterId: req.session.user.id,
        promoterTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/staff/record', requireManagement, async (req, res) => {
    try {
      const { userId, recordType, content } = req.body;
      if (!userId || !recordType || !content) {
        return res.status(400).json({ error: 'userId, recordType, and content are required.' });
      }
      const userObj = client.isReady() ? await client.users.fetch(userId).catch(() => null) : null;
      const record = await staffService.addStaffRecord({
        guildId,
        targetUser: userObj || { id: userId, tag: userId },
        recordType,
        content,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, record });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 9. TICKETS & TRANSCRIPTS
  router.get('/tickets', async (req, res) => {
    try {
      const tickets = await query(
        `SELECT t.*,
           (SELECT message_count FROM ticket_transcripts tt WHERE tt.ticket_id = t.id LIMIT 1) AS transcript_messages
         FROM tickets t
         WHERE t.guild_id = $1
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [guildId]
      );
      res.json({ tickets: tickets.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/tickets/:id/transcript', async (req, res) => {
    try {
      const tRes = await query(
        `SELECT * FROM ticket_transcripts WHERE ticket_id = $1 AND guild_id = $2`,
        [Number(req.params.id), guildId]
      );
      if (tRes.rows.length === 0) {
        return res.status(404).json({ error: 'Transcript not found for this ticket.' });
      }
      res.json({ transcript: tRes.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/tickets/:id/close', requireManagement, async (req, res) => {
    try {
      const tRes = await query(`SELECT * FROM tickets WHERE id = $1 AND guild_id = $2 AND status = 'open'`, [
        Number(req.params.id),
        guildId,
      ]);
      if (tRes.rows.length === 0) {
        return res.status(404).json({ error: 'Open ticket not found.' });
      }
      const ticket = await ticketService.closeTicket({
        client,
        guildId,
        channelId: tRes.rows[0].channel_id,
        closedById: req.session.user.id,
        closedByTag: req.session.user.tag,
        reason: req.body?.reason || 'Closed via web dashboard',
        source: 'dashboard',
      });
      res.json({ ok: true, ticket });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 10. APPLICATIONS
  router.get('/applications', async (req, res) => {
    try {
      const [submissions, types] = await Promise.all([
        query(`SELECT * FROM applications WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [guildId]),
        query(`SELECT * FROM application_types WHERE guild_id = $1 ORDER BY created_at DESC`, [guildId]),
      ]);
      res.json({ applications: submissions.rows, types: types.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/applications/:id/review', requireManagement, async (req, res) => {
    try {
      const { decision, reason } = req.body;
      const result = await reviewApplication({
        client,
        guildId,
        appId: Number(req.params.id),
        decision,
        reason: reason || 'Reviewed via dashboard',
        reviewerId: req.session.user.id,
        reviewerTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, application: result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 11. LOA MANAGEMENT
  router.get('/loas', async (req, res) => {
    try {
      const loas = await query(`SELECT * FROM loa_requests WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 100`, [guildId]);
      res.json({ loas: loas.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/loas/:id/review', requireManagement, async (req, res) => {
    try {
      const { action, reason } = req.body;
      const result = await reviewLoaRequest({
        client,
        guildId,
        loaId: Number(req.params.id),
        action,
        reason: reason || 'Reviewed via dashboard',
        reviewerId: req.session.user.id,
        reviewerTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, loa: result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 12. FEEDBACK & SUGGESTIONS
  router.get('/community', async (req, res) => {
    try {
      const [feedback, suggestions] = await Promise.all([
        query(`SELECT * FROM feedback WHERE guild_id = $1 ORDER BY created_at DESC LIMIT 50`, [guildId]),
        query(
          `SELECT s.*,
             (SELECT COUNT(*)::int FROM suggestion_votes sv WHERE sv.suggestion_id = s.id AND sv.vote_type = 'up') AS upvotes,
             (SELECT COUNT(*)::int FROM suggestion_votes sv WHERE sv.suggestion_id = s.id AND sv.vote_type = 'down') AS downvotes
           FROM suggestions s
           WHERE s.guild_id = $1
           ORDER BY s.created_at DESC
           LIMIT 50`,
          [guildId]
        ),
      ]);
      res.json({ feedback: feedback.rows, suggestions: suggestions.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/suggestions/:id/review', requireManagement, async (req, res) => {
    try {
      const { status, reviewNote } = req.body;
      const result = await reviewSuggestion({
        client,
        guildId,
        suggestionId: Number(req.params.id),
        status,
        reviewNote,
        reviewerId: req.session.user.id,
        reviewerTag: req.session.user.tag,
        source: 'dashboard',
      });
      res.json({ ok: true, suggestion: result });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  // 13. AUDIT LOGS
  router.get('/audit-logs', async (req, res) => {
    try {
      const logs = await getAuditLogs(guildId, {
        limit: Number(req.query.limit) || 100,
        source: req.query.source || null,
        search: req.query.search || null,
      });
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 14. SERVER CONFIGURATION
  router.get('/config', async (req, res) => {
    try {
      const cfg = await getServerConfig(guildId);
      res.json({ config: cfg });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/config', requireManagement, async (req, res) => {
    try {
      const updated = await updateServerConfig(guildId, req.body || {});
      await logAudit({
        guildId,
        actorId: req.session.user.id,
        actorTag: req.session.user.tag,
        source: 'dashboard',
        action: 'SERVER_CONFIG_UPDATE',
        details: { updatedKeys: Object.keys(req.body || {}) },
      });
      res.json({ ok: true, config: updated });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createApiRouter };
