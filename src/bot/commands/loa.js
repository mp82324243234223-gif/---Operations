const {
  SlashCommandBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { query } = require('../../db/pool');
const { getServerConfig } = require('../../services/configService');
const { hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { logAudit } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function resolveManagementRole(guild, serverConfig) {
  await guild.roles.fetch().catch(() => null);
  if (serverConfig.management_role_id) {
    const byId = guild.roles.cache.get(serverConfig.management_role_id);
    if (byId) return byId;
  }
  const byName = guild.roles.cache.find((r) => r.name === (serverConfig.management_role_name || '𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭 𝐓𝐞𝐚𝐦'));
  return byName || null;
}

async function submitLoaRequest({ client, guild, user, startDate, endDate, reason }) {
  const cfg = await getServerConfig(guild.id);
  const staffLogsChannelId = cfg.staff_logs_channel_id || '1584343450696818718';
  const channel = await client.channels.fetch(staffLogsChannelId).catch(() => null);
  if (!channel || !channel.isTextBased()) {
    throw new Error(`Staff Logs channel (${staffLogsChannelId}) could not be found or is inaccessible.`);
  }

  const res = await query(
    `INSERT INTO loa_requests (guild_id, user_id, user_tag, start_date, end_date, reason, status, log_channel_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)
     RETURNING *`,
    [guild.id, user.id, user.tag, startDate, endDate, reason, staffLogsChannelId]
  );
  const loa = res.rows[0];

  const mgmtRole = await resolveManagementRole(guild, cfg);
  const roleMention = mgmtRole ? `<@&${mgmtRole.id}>` : `**${cfg.management_role_name || '𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭 𝐓𝐞𝐚𝐦'}**`;

  const embed = brandEmbed({
    title: `📅 Leave of Absence Request • #${loa.id}`,
    description: `${roleMention} — A new Leave of Absence request has been submitted.`,
    color: '#D97706',
    fields: [
      { name: 'Requester', value: `<@${user.id}> (${user.tag} | \`${user.id}\`)`, inline: false },
      { name: 'Start Date', value: startDate, inline: true },
      { name: 'End Date', value: endDate, inline: true },
      { name: 'Status', value: '🟡 Pending', inline: true },
      { name: 'Reason', value: reason, inline: false },
    ],
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`loa:approve:${loa.id}`).setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`loa:deny:${loa.id}`).setLabel('Deny').setEmoji('❌').setStyle(ButtonStyle.Danger)
  );

  const sent = await channel.send({ content: roleMention, embeds: [embed], components: [row] });
  await query('UPDATE loa_requests SET log_message_id = $1 WHERE id = $2', [sent.id, loa.id]);

  await logAudit({
    guildId: guild.id,
    actorId: user.id,
    actorTag: user.tag,
    action: 'LOA_REQUEST_SUBMIT',
    targetId: String(loa.id),
    details: { startDate, endDate, reason },
  });

  return loa;
}

async function reviewLoaRequest({ client, guildId, loaId, action, reason = 'No reason provided', reviewerId, reviewerTag, source = 'discord' }) {
  const res = await query('SELECT * FROM loa_requests WHERE id = $1 AND guild_id = $2', [loaId, guildId]);
  if (res.rows.length === 0) throw new Error(`LOA request #${loaId} not found.`);
  const loa = res.rows[0];

  const normalized = action.toLowerCase();
  if (loa.status !== 'pending' && normalized !== 'ended') {
    throw new Error(`LOA request #${loaId} is already ${loa.status}.`);
  }

  const newStatus = normalized === 'approve' || normalized === 'approved'
    ? 'approved'
    : normalized === 'deny' || normalized === 'denied'
    ? 'denied'
    : 'ended';

  await query(
    `UPDATE loa_requests
     SET status = $1, reviewed_by = $2, reviewed_by_tag = $3, decision_reason = $4, reviewed_at = NOW()
     WHERE id = $5`,
    [newStatus, reviewerId, reviewerTag, reason, loaId]
  );

  if (client.isReady() && loa.log_channel_id && loa.log_message_id) {
    const ch = await client.channels.fetch(loa.log_channel_id).catch(() => null);
    const msg = ch ? await ch.messages.fetch(loa.log_message_id).catch(() => null) : null;
    if (msg) {
      const statusDisplay =
        newStatus === 'approved' ? '🟢 Approved' : newStatus === 'denied' ? '🔴 Denied' : '⚫ Ended';
      const updatedEmbed = brandEmbed({
        title: `📅 Leave of Absence Request • #${loa.id}`,
        color: newStatus === 'approved' ? '#16A34A' : newStatus === 'denied' ? '#DC2626' : '#475569',
        fields: [
          { name: 'Requester', value: `<@${loa.user_id}> (${loa.user_tag})`, inline: false },
          { name: 'Start Date', value: loa.start_date, inline: true },
          { name: 'End Date', value: loa.end_date, inline: true },
          { name: 'Status', value: statusDisplay, inline: true },
          { name: 'Reason', value: loa.reason, inline: false },
          { name: 'Reviewed By', value: `<@${reviewerId}>`, inline: true },
          { name: 'Decision Note', value: reason || 'None', inline: false },
        ],
      });
      await msg.edit({ embeds: [updatedEmbed], components: [] }).catch(() => null);
    }
  }

  if (client.isReady()) {
    const user = await client.users.fetch(loa.user_id).catch(() => null);
    if (user) {
      await user
        .send({
          embeds: [
            brandEmbed({
              title: `LOA Request ${newStatus.toUpperCase()} • Toronto Roleplay`,
              description: `Your Leave of Absence request (#${loa.id}) from **${loa.start_date}** to **${loa.end_date}** has been **${newStatus}**.`,
              color: newStatus === 'approved' ? '#16A34A' : newStatus === 'denied' ? '#DC2626' : '#475569',
              fields: [
                { name: 'Reviewed By', value: reviewerTag, inline: true },
                { name: 'Note', value: reason || 'None', inline: false },
              ],
            }),
          ],
        })
        .catch(() => null);
    }
  }

  await logAudit({
    guildId,
    actorId: reviewerId,
    actorTag: reviewerTag,
    source,
    action: `LOA_${newStatus.toUpperCase()}`,
    targetId: String(loaId),
    details: { requesterId: loa.user_id, reason },
  });

  return { ...loa, status: newStatus, reviewed_by: reviewerId, reviewed_by_tag: reviewerTag, decision_reason: reason };
}

module.exports = {
  submitLoaRequest,
  reviewLoaRequest,
  data: new SlashCommandBuilder()
    .setName('loa')
    .setDescription('Leave of Absence system')
    .addSubcommand((sub) => sub.setName('request').setDescription('Submit a Leave of Absence request'))
    .addSubcommand((sub) =>
      sub
        .setName('manage')
        .setDescription('Approve, deny, or end an LOA request (Management Team)')
        .addIntegerOption((opt) => opt.setName('loa_id').setDescription('LOA request ID').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('action')
            .setDescription('Decision')
            .setRequired(true)
            .addChoices(
              { name: 'Approve', value: 'approved' },
              { name: 'Deny', value: 'denied' },
              { name: 'End LOA Early', value: 'ended' }
            )
        )
        .addStringOption((opt) => opt.setName('reason').setDescription('Optional decision note'))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'request') {
      if (!hasStaffRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can submit LOA requests.')], ephemeral: true });
      }

      const modal = new ModalBuilder().setCustomId('loa:submit_modal').setTitle('Leave of Absence Request');
      const startInput = new TextInputBuilder()
        .setCustomId('start_date')
        .setLabel('Start Date (e.g., 2026-01-10)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(64);
      const endInput = new TextInputBuilder()
        .setCustomId('end_date')
        .setLabel('End Date (e.g., 2026-01-17)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(64);
      const reasonInput = new TextInputBuilder()
        .setCustomId('reason')
        .setLabel('Reason for Leave of Absence')
        .setStyle(TextInputStyle.Paragraph)
        .setRequired(true)
        .setMaxLength(1000);

      modal.addComponents(
        new ActionRowBuilder().addComponents(startInput),
        new ActionRowBuilder().addComponents(endInput),
        new ActionRowBuilder().addComponents(reasonInput)
      );

      return interaction.showModal(modal);
    }

    if (sub === 'manage') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.reply({
          embeds: [errorEmbed('Permission Denied', 'Only the Management Team and higher authorized management can manage LOA requests.')],
          ephemeral: true,
        });
      }

      await interaction.deferReply({ ephemeral: true });
      const loaId = interaction.options.getInteger('loa_id', true);
      const action = interaction.options.getString('action', true);
      const reason = interaction.options.getString('reason') || 'Reviewed by management';

      try {
        const result = await reviewLoaRequest({
          client,
          guildId: interaction.guildId,
          loaId,
          action,
          reason,
          reviewerId: interaction.user.id,
          reviewerTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('LOA Updated', `LOA Request **#${result.id}** marked as **${result.status}** and requester notified.`)],
        });
      } catch (err) {
        return interaction.editReply({ embeds: [errorEmbed('LOA Error', err.message)] });
      }
    }
  },
};
