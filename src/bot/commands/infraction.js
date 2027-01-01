const { SlashCommandBuilder } = require('discord.js');
const { query } = require('../../db/pool');
const { hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { ensureStaffProfile } = require('../../services/staffService');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const { brandEmbed, infoEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function nextInfractionId() {
  const res = await query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM infractions`);
  return `INF-${String(res.rows[0].next_id).padStart(4, '0')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('infraction')
    .setDescription('Manage staff infractions')
    .addSubcommand((sub) =>
      sub
        .setName('issue')
        .setDescription('Issue an infraction to a staff member')
        .addUserOption((opt) => opt.setName('member').setDescription('Staff member').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('type')
            .setDescription('Type of infraction')
            .setRequired(true)
            .addChoices(
              { name: 'Activity Notice', value: 'Activity Notice' },
              { name: 'Warning', value: 'Warning' },
              { name: 'Strike', value: 'Strike' },
              { name: 'Suspension', value: 'Suspension' },
              { name: 'Demotion', value: 'Demotion' },
              { name: 'Termination', value: 'Termination' }
            )
        )
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for infraction').setRequired(true))
        .addStringOption((opt) => opt.setName('evidence').setDescription('Evidence link or description').setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('List active staff infractions')
        .addUserOption((opt) => opt.setName('member').setDescription('Filter by staff member').setRequired(false))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a staff infraction and log to audit history')
        .addStringOption((opt) => opt.setName('infraction_id').setDescription('Infraction ID (e.g. INF-0001)').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for removal').setRequired(true))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'issue' || sub === 'remove') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only authorized management can issue or remove staff infractions.')], ephemeral: true });
      }
    } else if (!hasStaffRole(interaction.member, serverConfig)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can view infractions.')], ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: sub === 'list' });

    if (sub === 'issue') {
      const target = interaction.options.getUser('member', true);
      const type = interaction.options.getString('type', true);
      const reason = interaction.options.getString('reason', true);
      const evidence = interaction.options.getString('evidence') || 'None provided';
      const infractionId = await nextInfractionId();

      await ensureStaffProfile(interaction.guildId, target.id, target.tag);

      let dmSent = false;
      await target
        .send({
          embeds: [
            brandEmbed({
              title: `Staff Infraction Issued • ${infractionId}`,
              description: `You have received a staff infraction in **${serverConfig.server_name || 'Toronto Roleplay'}**.`,
              color: '#DC2626',
              fields: [
                { name: 'Type', value: type, inline: true },
                { name: 'Issued By', value: interaction.user.tag, inline: true },
                { name: 'Reason', value: reason, inline: false },
                { name: 'Evidence', value: evidence, inline: false },
              ],
            }),
          ],
        })
        .then(() => {
          dmSent = true;
        })
        .catch(() => {});

      await query(
        `INSERT INTO infractions (infraction_id, guild_id, user_id, user_tag, issued_by, issued_by_tag, infraction_type, reason, evidence, dm_sent)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [infractionId, interaction.guildId, target.id, target.tag, interaction.user.id, interaction.user.tag, type, reason, evidence, dmSent]
      );

      await logAudit({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
        action: 'INFRACTION_ISSUE',
        targetId: infractionId,
        details: { targetUserId: target.id, type, reason, evidence },
      });

      await sendChannelLog(
        client,
        interaction.guildId,
        'staff_movements_channel_id',
        buildSimpleLogEmbed({
          title: `Staff Infraction Issued • ${infractionId}`,
          color: '#DC2626',
          fields: [
            { name: 'Staff Member', value: `<@${target.id}> (${target.tag})`, inline: true },
            { name: 'Type', value: type, inline: true },
            { name: 'Issued By', value: `<@${interaction.user.id}>`, inline: true },
            { name: 'Reason', value: reason, inline: false },
            { name: 'Evidence', value: evidence, inline: false },
          ],
        })
      );

      return interaction.editReply({
        embeds: [
          successEmbed('Infraction Issued', `Issued **${type}** (\`${infractionId}\`) to <@${target.id}>.`, [
            { name: 'DM Delivered', value: dmSent ? 'Yes' : 'No (DMs closed)', inline: true },
          ]),
        ],
      });
    }

    if (sub === 'list') {
      const target = interaction.options.getUser('member');
      const res = target
        ? await query(
            `SELECT * FROM infractions WHERE guild_id = $1 AND user_id = $2 AND active = TRUE ORDER BY created_at DESC LIMIT 15`,
            [interaction.guildId, target.id]
          )
        : await query(
            `SELECT * FROM infractions WHERE guild_id = $1 AND active = TRUE ORDER BY created_at DESC LIMIT 15`,
            [interaction.guildId]
          );

      if (res.rows.length === 0) {
        return interaction.editReply({ embeds: [infoEmbed('Staff Infractions', 'No active infractions found.')] });
      }

      const lines = res.rows.map((r) => {
        const ts = Math.floor(new Date(r.created_at).getTime() / 1000);
        return `**${r.infraction_id}** • \`${r.infraction_type}\` • <@${r.user_id}> • <t:${ts}:d>\nReason: ${r.reason}`;
      });

      return interaction.editReply({
        embeds: [infoEmbed(target ? `Infractions • ${target.tag}` : 'Active Server Infractions', lines.join('\n\n'))],
      });
    }

    if (sub === 'remove') {
      const infractionId = interaction.options.getString('infraction_id', true).trim().toUpperCase();
      const removalReason = interaction.options.getString('reason', true);

      const existing = await query('SELECT * FROM infractions WHERE guild_id = $1 AND infraction_id = $2', [
        interaction.guildId,
        infractionId,
      ]);
      if (existing.rows.length === 0) {
        return interaction.editReply({ embeds: [errorEmbed('Not Found', `Infraction \`${infractionId}\` does not exist.`)] });
      }
      const inf = existing.rows[0];
      if (!inf.active) {
        return interaction.editReply({ embeds: [errorEmbed('Already Removed', `Infraction \`${infractionId}\` was already removed.`)] });
      }

      await query(`UPDATE infractions SET active = FALSE WHERE id = $1`, [inf.id]);
      await query(
        `INSERT INTO infraction_audit_history (infraction_id, guild_id, target_user_id, original_type, original_reason, removed_by, removed_by_tag, removal_reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [inf.infraction_id, interaction.guildId, inf.user_id, inf.infraction_type, inf.reason, interaction.user.id, interaction.user.tag, removalReason]
      );

      await logAudit({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
        action: 'INFRACTION_REMOVE',
        targetId: infractionId,
        details: { targetUserId: inf.user_id, removalReason },
      });

      await sendChannelLog(
        client,
        interaction.guildId,
        'staff_movements_channel_id',
        buildSimpleLogEmbed({
          title: `Staff Infraction Removed • ${infractionId}`,
          color: '#16A34A',
          fields: [
            { name: 'Staff Member', value: `<@${inf.user_id}>`, inline: true },
            { name: 'Removed By', value: `<@${interaction.user.id}>`, inline: true },
            { name: 'Removal Reason', value: removalReason, inline: false },
          ],
        })
      );

      return interaction.editReply({
        embeds: [successEmbed('Infraction Removed', `Infraction \`${infractionId}\` removed and archived in audit history.`)],
      });
    }
  },
};
