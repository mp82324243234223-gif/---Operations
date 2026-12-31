const { SlashCommandBuilder } = require('discord.js');
const { query } = require('../../db/pool');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

const cooldowns = new Map();

module.exports = {
  data: new SlashCommandBuilder()
    .setName('request')
    .setDescription('Request in-game or Discord staff assistance')
    .addSubcommand((sub) =>
      sub
        .setName('online')
        .setDescription('Request an online staff member')
        .addStringOption((opt) => opt.setName('reason').setDescription('What do you need assistance with?').setRequired(true))
        .addStringOption((opt) => opt.setName('location').setDescription('In-game location or Discord channel'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('moderator')
        .setDescription('Request a Moderator')
        .addStringOption((opt) => opt.setName('reason').setDescription('What do you need a Moderator for?').setRequired(true))
        .addStringOption((opt) => opt.setName('location').setDescription('In-game location or Discord channel'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('administrator')
        .setDescription('Request an Administrator')
        .addStringOption((opt) => opt.setName('reason').setDescription('What do you need an Administrator for?').setRequired(true))
        .addStringOption((opt) => opt.setName('location').setDescription('In-game location or Discord channel'))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();
    const cooldownSec = Number(serverConfig.staff_request_cooldown_seconds || 300);
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const expiresAt = cooldowns.get(key) || 0;

    if (Date.now() < expiresAt) {
      const remaining = Math.ceil((expiresAt - Date.now()) / 1000);
      return interaction.reply({
        embeds: [errorEmbed('Cooldown Active', `Please wait **${remaining}s** before submitting another staff request.`)],
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    const reason = interaction.options.getString('reason', true);
    const location = interaction.options.getString('location') || 'Not specified';

    const roleMap = {
      online: serverConfig.online_staff_role_id || serverConfig.ticket_support_role_id,
      moderator: serverConfig.moderator_role_id || serverConfig.online_staff_role_id,
      administrator: serverConfig.administrator_role_id || serverConfig.management_role_id,
    };

    const targetRoleId = roleMap[sub] || null;
    const targetChannelId = serverConfig.staff_request_channel_id || interaction.channelId;
    const targetChannel = await client.channels.fetch(targetChannelId).catch(() => null);

    if (!targetChannel || !targetChannel.isTextBased()) {
      return interaction.editReply({ embeds: [errorEmbed('Configuration Error', 'Staff request channel is invalid or inaccessible.')] });
    }

    const labelMap = {
      online: 'Online Staff Request',
      moderator: 'Moderator Request',
      administrator: 'Administrator Request',
    };

    const pingContent = targetRoleId ? `<@&${targetRoleId}>` : null;
    const requestEmbed = brandEmbed({
      title: `🚨 ${labelMap[sub]}`,
      color: sub === 'administrator' ? '#DC2626' : '#2563EB',
      fields: [
        { name: 'Requester', value: `<@${interaction.user.id}> (${interaction.user.tag})`, inline: true },
        { name: 'Location', value: location, inline: true },
        { name: 'Reason', value: reason, inline: false },
      ],
    });

    await targetChannel.send({ content: pingContent || undefined, embeds: [requestEmbed] });

    cooldowns.set(key, Date.now() + cooldownSec * 1000);

    await query(
      `INSERT INTO staff_requests (guild_id, requester_id, requester_tag, request_type, reason, location, pinged_role_id, channel_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [interaction.guildId, interaction.user.id, interaction.user.tag, sub, reason, location, targetRoleId, targetChannelId]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: `STAFF_REQUEST_${sub.toUpperCase()}`,
      details: { reason, location, pingedRoleId: targetRoleId },
    });

    await sendChannelLog(
      client,
      interaction.guildId,
      'staff_logs_channel_id',
      buildSimpleLogEmbed({
        title: labelMap[sub],
        color: '#2563EB',
        fields: [
          { name: 'Requester', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Location', value: location, inline: true },
          { name: 'Reason', value: reason, inline: false },
        ],
      })
    );

    await interaction.editReply({
      embeds: [successEmbed('Request Sent', `Your **${labelMap[sub]}** has been dispatched to <#${targetChannelId}>.`)],
    });
  },
};
