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
    .setName('warn')
    .setDescription('Warn a server member and record a moderation case')
    .addUserOption((opt) => opt.setName('member').setDescription('Member to warn').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for warning').setRequired(true)),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'You do not have permission to warn members.')], ephemeral: true });
    }

    await interaction.deferReply();
    const target = interaction.options.getUser('member', true);
    const reason = interaction.options.getString('reason', true);
    const caseId = await nextCaseId();

    let dmSent = false;
    await target
      .send({
        embeds: [
          brandEmbed({
            title: `Warning Received • ${serverConfig.server_name || 'Toronto Roleplay'}`,
            description: `You have received a formal warning.`,
            color: '#D97706',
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

    await query(
      `INSERT INTO moderation_cases (case_id, guild_id, user_id, user_tag, moderator_id, moderator_tag, action_type, reason, dm_sent)
       VALUES ($1, $2, $3, $4, $5, $6, 'warn', $7, $8)`,
      [caseId, interaction.guildId, target.id, target.tag, interaction.user.id, interaction.user.tag, reason, dmSent]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'MOD_WARN',
      targetId: target.id,
      details: { caseId, reason, dmSent },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'mod_logs_channel_id',
      buildSimpleLogEmbed({
        title: `Member Warned • ${caseId}`,
        color: '#D97706',
        fields: [
          { name: 'Member', value: `<@${target.id}> (${target.tag})`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'DM Delivered', value: dmSent ? 'Yes' : 'No (DMs closed)', inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [
        successEmbed('Member Warned', `<@${target.id}> has been warned.`, [
          { name: 'Case ID', value: caseId, inline: true },
          { name: 'DM Sent', value: dmSent ? 'Yes' : 'No', inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
