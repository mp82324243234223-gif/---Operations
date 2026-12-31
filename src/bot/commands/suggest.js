const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { query } = require('../../db/pool');
const { getServerConfig } = require('../../services/configService');
const { logAudit } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function getSuggestionCounts(suggestionId) {
  const res = await query(
    `SELECT
       COUNT(*) FILTER (WHERE vote_type = 'up')::int AS up,
       COUNT(*) FILTER (WHERE vote_type = 'down')::int AS down
     FROM suggestion_votes
     WHERE suggestion_id = $1`,
    [suggestionId]
  );
  return res.rows[0] || { up: 0, down: 0 };
}

function buildSuggestionEmbed(suggestion, counts, serverConfig) {
  const statusMap = {
    pending: { label: '🟡 Pending Review', color: serverConfig?.embed_color || '#1E3A8A' },
    approved: { label: '🟢 Approved', color: '#16A34A' },
    denied: { label: '🔴 Denied', color: '#DC2626' },
    implemented: { label: '🟣 Implemented', color: '#7C3AED' },
  };
  const meta = statusMap[suggestion.status] || statusMap.pending;

  const fields = [
    { name: 'Author', value: `<@${suggestion.user_id}> (${suggestion.user_tag})`, inline: true },
    { name: 'Status', value: meta.label, inline: true },
    { name: 'Votes', value: `👍 **${counts.up}** | 👎 **${counts.down}**`, inline: true },
  ];
  if (suggestion.review_note) {
    fields.push({ name: 'Management Response', value: suggestion.review_note, inline: false });
  }

  return brandEmbed({
    title: `💡 Suggestion #${suggestion.id}`,
    description: suggestion.content,
    color: meta.color,
    fields,
  });
}

function buildSuggestionRow(suggestionId, counts, disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`suggest:up:${suggestionId}`)
      .setLabel(`Upvote (${counts.up})`)
      .setEmoji('👍')
      .setStyle(ButtonStyle.Success)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId(`suggest:down:${suggestionId}`)
      .setLabel(`Downvote (${counts.down})`)
      .setEmoji('👎')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled)
  );
}

async function reviewSuggestion({ client, guildId, suggestionId, status, reviewNote, reviewerId, reviewerTag, source = 'dashboard' }) {
  const res = await query(
    `UPDATE suggestions SET status = $1, review_note = $2, reviewed_by = $3 WHERE id = $4 AND guild_id = $5 RETURNING *`,
    [status, reviewNote || null, reviewerId, suggestionId, guildId]
  );
  if (res.rows.length === 0) throw new Error('Suggestion not found.');
  const suggestion = res.rows[0];
  const counts = await getSuggestionCounts(suggestion.id);
  const cfg = await getServerConfig(guildId);

  if (client.isReady() && suggestion.channel_id && suggestion.message_id) {
    const ch = await client.channels.fetch(suggestion.channel_id).catch(() => null);
    const msg = ch ? await ch.messages.fetch(suggestion.message_id).catch(() => null) : null;
    if (msg) {
      await msg
        .edit({
          embeds: [buildSuggestionEmbed(suggestion, counts, cfg)],
          components: [buildSuggestionRow(suggestion.id, counts, status !== 'pending')],
        })
        .catch(() => null);
    }
  }

  await logAudit({
    guildId,
    actorId: reviewerId,
    actorTag: reviewerTag,
    source,
    action: `SUGGESTION_${status.toUpperCase()}`,
    targetId: String(suggestionId),
    details: { reviewNote },
  });

  return { ...suggestion, ...counts };
}

module.exports = {
  getSuggestionCounts,
  buildSuggestionEmbed,
  buildSuggestionRow,
  reviewSuggestion,
  data: new SlashCommandBuilder()
    .setName('suggest')
    .setDescription('Submit community suggestions')
    .addSubcommand((sub) =>
      sub
        .setName('submit')
        .setDescription('Submit a suggestion for Toronto Roleplay')
        .addStringOption((opt) => opt.setName('suggestion').setDescription('Your suggestion').setRequired(true))
    ),

  async execute(interaction, client, serverConfig) {
    await interaction.deferReply({ ephemeral: true });
    const content = interaction.options.getString('suggestion', true);

    const channelId = serverConfig.suggestions_channel_id || interaction.channelId;
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      return interaction.editReply({ embeds: [errorEmbed('Channel Error', 'Suggestions channel could not be found.')] });
    }

    const res = await query(
      `INSERT INTO suggestions (guild_id, user_id, user_tag, content, status, channel_id)
       VALUES ($1, $2, $3, $4, 'pending', $5)
       RETURNING *`,
      [interaction.guildId, interaction.user.id, interaction.user.tag, content, channelId]
    );
    const suggestion = res.rows[0];
    const counts = { up: 0, down: 0 };

    const msg = await channel.send({
      embeds: [buildSuggestionEmbed(suggestion, counts, serverConfig)],
      components: [buildSuggestionRow(suggestion.id, counts, false)],
    });

    await query('UPDATE suggestions SET message_id = $1 WHERE id = $2', [msg.id, suggestion.id]);

    await logAudit({
      guildId: interaction.guildId,
      actorId: interaction.user.id,
      actorTag: interaction.user.tag,
      action: 'SUGGESTION_SUBMIT',
      targetId: String(suggestion.id),
    });

    await interaction.editReply({
      embeds: [successEmbed('Suggestion Posted', `Your suggestion **#${suggestion.id}** has been posted in <#${channelId}>.`)],
    });
  },
};
