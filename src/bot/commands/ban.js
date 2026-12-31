const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { query } = require('../../db/pool');
const { hasStaffRole } = require('../utils/permissions');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function nextCaseId() {
  const res = await query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM moderation_cases`);
  return `CASE-${String(res.rows[0].next_id).padStart(4, '0')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the Discord server')
    .addUserOption((opt) => opt.setName('member').setDescription('Member or user to ban').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for ban').setRequired(true))
    .addIntegerOption((opt) =>
      opt
        .setName('delete_messages')
        .setDescription('Delete recent message history')
        .addChoices(
          { name: 'None', value: 0 },
          { name: '1 Hour', value: 3600 },
          { name: '6 Hours', value: 21600 },
          { name: '24 Hours', value: 86400 },
          { name: '3 Days', value: 259200 },
          { name: '7 Days', value: 604800 }
        )
    ),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.BanMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'You do not have permission to ban members.')], ephemeral: true });
    }

    const user = interaction.options.getUser('member', true);
    const member = interaction.options.getMember('member');
    const reason = interaction.options.getString('reason', true);
    const deleteSeconds = interaction.options.getInteger('delete_messages') ?? 0;

    if (member && !member.bannable) {
      return interaction.reply({ embeds: [errorEmbed('Cannot Ban', 'I cannot ban this member due to role hierarchy or permissions.')], ephemeral: true });
    }

    await interaction.deferReply();
    const caseId = await nextCaseId();

    let dmSent = false;
    await user
      .send({
        embeds: [
          brandEmbed({
            title: `Banned • ${serverConfig.server_name || 'Toronto Roleplay'}`,
            description: `You have been banned from **${interaction.guild.name}**.`,
            color: '#991B1B',
            fields: [
              { name: 'Case ID', value: caseId, inline: true },
              { name: 'Reason', value: reason, inline: false },
            ],
          }),
        ],
      })
      .then(() => {
        dmSent = true;
      })
      .catch(() => {});

    await interaction.guild.members.ban(user.id, {
      deleteMessageSeconds: deleteSeconds,
      reason: `${caseId}: ${reason} (by ${interaction.user.tag})`,
    });

    await query(
      `INSERT INTO moderation_cases (case_id, guild_id, user_id, user_tag, moderator_id, moderator_tag, action_type, reason, dm_sent)
       VALUES ($1, $2, $3, $4, $5, $6, 'ban', $7, $8)`,
      [caseId, interaction.guildId, user.id, user.tag, interaction.user.id, interaction.user.tag, reason, dmSent]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'MOD_BAN',
      targetId: user.id,
      details: { caseId, reason, deleteSeconds, dmSent },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'mod_logs_channel_id',
      buildSimpleLogEmbed({
        title: `Member Banned • ${caseId}`,
        color: '#991B1B',
        fields: [
          { name: 'User', value: `${user.tag} (\`${user.id}\`)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'DM Sent', value: dmSent ? 'Yes' : 'No', inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [
        successEmbed('Member Banned', `**${user.tag}** (\`${user.id}\`) has been banned.`, [
          { name: 'Case ID', value: caseId, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
