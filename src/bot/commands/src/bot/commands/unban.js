const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { query } = require('../../db/pool');
const { hasStaffRole } = require('../utils/permissions');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const { successEmbed, errorEmbed } = require('../utils/embeds');

async function nextCaseId() {
  const res = await query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM moderation_cases`);
  return `CASE-${String(res.rows[0].next_id).padStart(4, '0')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a user by Discord User ID')
    .addStringOption((opt) => opt.setName('user_id').setDescription('Discord User ID to unban').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for unban').setRequired(true)),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'You do not have permission to unban users.')], ephemeral: true });
    }

    const userId = interaction.options.getString('user_id', true).trim();
    const reason = interaction.options.getString('reason', true);

    if (!/^\d{17,21}$/.test(userId)) {
      return interaction.reply({ embeds: [errorEmbed('Invalid User ID', 'Please enter a valid numeric Discord user ID.')], ephemeral: true });
    }

    await interaction.deferReply();
    const banEntry = await interaction.guild.bans.fetch(userId).catch(() => null);
    if (!banEntry) {
      return interaction.editReply({ embeds: [errorEmbed('Not Banned', `User \`${userId}\` is not currently banned in this server.`)] });
    }

    await interaction.guild.members.unban(userId, `${reason} (by ${interaction.user.tag})`);
    const caseId = await nextCaseId();

    await query(
      `INSERT INTO moderation_cases (case_id, guild_id, user_id, user_tag, moderator_id, moderator_tag, action_type, reason, dm_sent)
       VALUES ($1, $2, $3, $4, $5, $6, 'unban', $7, FALSE)`,
      [caseId, interaction.guildId, userId, banEntry.user.tag, interaction.user.id, interaction.user.tag, reason]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'MOD_UNBAN',
      targetId: userId,
      details: { caseId, reason },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'mod_logs_channel_id',
      buildSimpleLogEmbed({
        title: `User Unbanned • ${caseId}`,
        color: '#16A34A',
        fields: [
          { name: 'User', value: `${banEntry.user.tag} (\`${userId}\`)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [
        successEmbed('User Unbanned', `**${banEntry.user.tag}** (\`${userId}\`) has been unbanned.`, [
          { name: 'Case ID', value: caseId, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
