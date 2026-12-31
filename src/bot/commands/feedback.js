const { SlashCommandBuilder } = require('discord.js');
const { query } = require('../../db/pool');
const { logAudit } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('feedback')
    .setDescription('Submit feedback for Toronto Roleplay')
    .addStringOption((opt) => opt.setName('message').setDescription('Your feedback').setRequired(true))
    .addIntegerOption((opt) =>
      opt.setName('rating').setDescription('Rating from 1 to 5 stars').setMinValue(1).setMaxValue(5)
    ),

  async execute(interaction, client, serverConfig) {
    await interaction.deferReply({ ephemeral: true });
    const message = interaction.options.getString('message', true);
    const rating = interaction.options.getInteger('rating');

    const channelId = serverConfig.feedback_channel_id || serverConfig.staff_logs_channel_id;
    const channel = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
    if (!channel || !channel.isTextBased()) {
      return interaction.editReply({ embeds: [errorEmbed('Not Configured', 'No feedback channel is configured yet.')] });
    }

    const submittedAt = new Date();
    const fields = [
      { name: 'Submitted By', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
      { name: 'Date', value: `<t:${Math.floor(submittedAt.getTime() / 1000)}:F>`, inline: true },
    ];
    if (rating) {
      fields.push({ name: 'Rating', value: '⭐'.repeat(rating) + ` (${rating}/5)`, inline: true });
    }

    const sent = await channel.send({
      embeds: [
        brandEmbed({
          title: '💬 Community Feedback',
          description: message,
          color: serverConfig.embed_color || '#1E3A8A',
          fields,
          thumbnail: interaction.user.displayAvatarURL(),
        }),
      ],
    });

    await query(
      `INSERT INTO feedback (guild_id, user_id, user_tag, message, rating, channel_id, message_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [interaction.guildId, interaction.user.id, interaction.user.tag, message, rating, channelId, sent.id]
    );

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'FEEDBACK_SUBMIT',
      details: { rating },
    });

    await interaction.editReply({
      embeds: [successEmbed('Feedback Submitted', 'Thank you! Your feedback has been sent to our team.')],
    });
  },
};
