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
    .setName('kick')
    .setDescription('Kick a member from the Discord server')
    .addUserOption((opt) => opt.setName('member').setDescription('Member to kick').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for kick').setRequired(true)),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.KickMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'You do not have permission to kick members.')], ephemeral: true });
    }

    const member = interaction.options.getMember('member');
    const reason = interaction.options.getString('reason', true);
    if (!member) {
      return interaction.reply({ embeds: [errorEmbed('Member Not Found', 'That user is not in this server.')], ephemeral: true });
    }
    if (!member.kickable) {
      return interaction.reply({ embeds: [errorEmbed('Cannot Kick', 'I cannot kick this member due to role hierarchy or permissions.')], ephemeral: true });
    }

    await interaction.deferReply();
    const caseId = await nextCaseId();

    let dmSent = false;
    await member.user
      .send({
        embeds: [
          brandEmbed({
            title: `Kicked • ${serverConfig.server_name || 'Toronto Roleplay'}`,
            description: `You have been kicked from **${interaction.guild.name}**.`,
            color: '#DC2626',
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

    await member.kick(`${caseId}: ${reason} (by ${interaction.user.tag})`);

    await query(
      `INSERT INTO moderation_cases (case_id, guild_id, user_id, user_tag, moderator_id, moderator_tag, action_type, reason, dm_sent)
       VALUES ($1, $2, $3, $4, $5, $6, 'kick', $7, $8)`,
      [caseId, interaction.guildId, member.id, member.user.tag, interaction.user.id, interaction.user.tag, reason, dmSent]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'MOD_KICK',
      targetId: member.id,
      details: { caseId, reason, dmSent },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'mod_logs_channel_id',
      buildSimpleLogEmbed({
        title: `Member Kicked • ${caseId}`,
        color: '#DC2626',
        fields: [
          { name: 'Member', value: `${member.user.tag} (\`${member.id}\`)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'DM Sent', value: dmSent ? 'Yes' : 'No', inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [
        successEmbed('Member Kicked', `**${member.user.tag}** was kicked.`, [
          { name: 'Case ID', value: caseId, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
