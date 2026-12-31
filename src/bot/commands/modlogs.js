const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { query } = require('../../db/pool');
const { hasStaffRole, hasManagementRole } = require('../utils/permissions');
const { logAudit } = require('../../services/auditService');
const { infoEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('modlogs')
    .setDescription('View and manage moderation history')
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('View moderation history for a member')
        .addUserOption((opt) => opt.setName('member').setDescription('Target member').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Mark a moderation case as removed while preserving historical records')
        .addStringOption((opt) => opt.setName('case_id').setDescription('Case ID (e.g. CASE-0001)').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for removal').setRequired(true))
    )
    .addSubcommand((sub) => sub.setName('guild').setDescription('View server-wide moderation statistics')),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can access moderation logs.')], ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    const sub = interaction.options.getSubcommand();

    if (sub === 'view') {
      const target = interaction.options.getUser('member', true);
      const res = await query(
        `SELECT * FROM moderation_cases
         WHERE guild_id = $1 AND user_id = $2
         ORDER BY created_at DESC
         LIMIT 20`,
        [interaction.guildId, target.id]
      );

      if (res.rows.length === 0) {
        return interaction.editReply({
          embeds: [infoEmbed(`Moderation Logs • ${target.tag}`, 'No moderation cases found for this member.')],
        });
      }

      const counts = { warn: 0, timeout: 0, kick: 0, ban: 0, unban: 0 };
      for (const r of res.rows) {
        if (r.active && counts[r.action_type] !== undefined) counts[r.action_type]++;
      }

      const lines = res.rows.slice(0, 12).map((r) => {
        const ts = Math.floor(new Date(r.created_at).getTime() / 1000);
        const statusTag = r.active ? '' : ' *(Removed)*';
        return `**${r.case_id}** • \`${r.action_type.toUpperCase()}\`${statusTag} • <t:${ts}:d>\nReason: ${r.reason}\nModerator: <@${r.moderator_id}>`;
      });

      return interaction.editReply({
        embeds: [
          infoEmbed(`Moderation Logs • ${target.tag}`, lines.join('\n\n'), [
            {
              name: 'Active Summary',
              value: `Warns: **${counts.warn}** | Timeouts: **${counts.timeout}** | Kicks: **${counts.kick}** | Bans: **${counts.ban}**`,
            },
          ]),
        ],
      });
    }

    if (sub === 'remove') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.editReply({ embeds: [errorEmbed('Permission Denied', 'Only management can remove moderation cases.')] });
      }

      const caseId = interaction.options.getString('case_id', true).trim().toUpperCase();
      const reason = interaction.options.getString('reason', true);

      const existing = await query('SELECT * FROM moderation_cases WHERE guild_id = $1 AND case_id = $2', [
        interaction.guildId,
        caseId,
      ]);
      if (existing.rows.length === 0) {
        return interaction.editReply({ embeds: [errorEmbed('Not Found', `No case found with ID \`${caseId}\`.`)] });
      }
      if (!existing.rows[0].active) {
        return interaction.editReply({ embeds: [errorEmbed('Already Removed', `Case \`${caseId}\` was already marked removed.`)] });
      }

      await query(
        `UPDATE moderation_cases
         SET active = FALSE, removed_by = $1, removed_reason = $2, removed_at = NOW()
         WHERE guild_id = $3 AND case_id = $4`,
        [interaction.user.id, reason, interaction.guildId, caseId]
      );

      await logAudit({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
        action: 'MODLOG_REMOVE',
        targetId: caseId,
        details: { reason },
      });

      return interaction.editReply({
        embeds: [successEmbed('Case Removed', `Case \`${caseId}\` has been marked removed (historical record preserved).`)],
      });
    }

    if (sub === 'guild') {
      const statsRes = await query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE active = TRUE)::int AS active_total,
           COUNT(*) FILTER (WHERE action_type = 'warn' AND active = TRUE)::int AS warns,
           COUNT(*) FILTER (WHERE action_type = 'timeout' AND active = TRUE)::int AS timeouts,
           COUNT(*) FILTER (WHERE action_type = 'kick' AND active = TRUE)::int AS kicks,
           COUNT(*) FILTER (WHERE action_type = 'ban' AND active = TRUE)::int AS bans,
           COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS last_7d,
           COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS last_30d
         FROM moderation_cases
         WHERE guild_id = $1`,
        [interaction.guildId]
      );

      const s = statsRes.rows[0];
      return interaction.editReply({
        embeds: [
          infoEmbed('Server Moderation Statistics', null, [
            { name: 'Total Historical Cases', value: String(s.total), inline: true },
            { name: 'Active Cases', value: String(s.active_total), inline: true },
            { name: 'Last 7 / 30 Days', value: `${s.last_7d} / ${s.last_30d}`, inline: true },
            { name: 'Active Warns', value: String(s.warns), inline: true },
            { name: 'Active Timeouts', value: String(s.timeouts), inline: true },
            { name: 'Active Kicks', value: String(s.kicks), inline: true },
            { name: 'Active Bans', value: String(s.bans), inline: true },
          ]),
        ],
      });
    }
  },
};
