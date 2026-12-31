const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { query } = require('../../db/pool');
const { hasStaffRole, parseDurationToSeconds } = require('../utils/permissions');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function nextCaseId() {
  const res = await query(`SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM moderation_cases`);
  return `CASE-${String(res.rows[0].next_id).padStart(4, '0')}`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Timeout a member for a specified duration')
    .addUserOption((opt) => opt.setName('member').setDescription('Member to timeout').setRequired(true))
    .addStringOption((opt) => opt.setName('duration').setDescription('Duration (e.g., 10m, 1h, 1d - max 28d)').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for timeout').setRequired(true)),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.ModerateMembers)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'You do not have permission to timeout members.')], ephemeral: true });
    }

    const member = interaction.options.getMember('member');
    const durationInput = interaction.options.getString('duration', true);
    const reason = interaction.options.getString('reason', true);

    if (!member) {
      return interaction.reply({ embeds: [errorEmbed('Member Not Found', 'That user is not currently in this server.')], ephemeral: true });
    }

    const durationSec = parseDurationToSeconds(durationInput);
    if (!durationSec) {
      return interaction.reply({ embeds: [errorEmbed('Invalid Duration', 'Use formats like `30s`, `10m`, `2h`, or `1d` (maximum 28d).')], ephemeral: true });
    }

    if (!member.moderatable) {
      return interaction.reply({ embeds: [errorEmbed('Cannot Timeout', 'I cannot timeout this member due to role hierarchy or permissions.')], ephemeral: true });
    }

    await interaction.deferReply();
    const caseId = await nextCaseId();

    await member.timeout(durationSec * 1000, `${caseId}: ${reason} (by ${interaction.user.tag})`);

    let dmSent = false;
    await member.user
      .send({
        embeds: [
          brandEmbed({
            title: `Timeout Applied • ${serverConfig.server_name || 'Toronto Roleplay'}`,
            description: `You have been timed out for **${durationInput}**.`,
            color: '#EA580C',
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
      `INSERT INTO moderation_cases (case_id, guild_id, user_id, user_tag, moderator_id, moderator_tag, action_type, reason, duration_seconds, dm_sent)
       VALUES ($1, $2, $3, $4, $5, $6, 'timeout', $7, $8, $9)`,
      [caseId, interaction.guildId, member.id, member.user.tag, interaction.user.id, interaction.user.tag, reason, durationSec, dmSent]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'MOD_TIMEOUT',
      targetId: member.id,
      details: { caseId, durationInput, durationSec, reason },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'mod_logs_channel_id',
      buildSimpleLogEmbed({
        title: `Member Timed Out • ${caseId}`,
        color: '#EA580C',
        fields: [
          { name: 'Member', value: `<@${member.id}> (${member.user.tag})`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Duration', value: durationInput, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [
        successEmbed('Member Timed Out', `<@${member.id}> was timed out for **${durationInput}**.`, [
          { name: 'Case ID', value: caseId, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
