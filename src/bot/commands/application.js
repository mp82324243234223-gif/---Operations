const {
  SlashCommandBuilder,
  ChannelType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { query } = require('../../db/pool');
const { hasManagementRole } = require('../utils/permissions');
const { logAudit } = require('../../services/auditService');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

async function reviewApplication({ client, guildId, appId, decision, reason, reviewerId, reviewerTag, source = 'discord' }) {
  const res = await query('SELECT * FROM applications WHERE id = $1 AND guild_id = $2', [appId, guildId]);
  if (res.rows.length === 0) throw new Error(`Application #${appId} not found.`);
  const app = res.rows[0];
  if (app.status !== 'pending') throw new Error(`Application #${appId} has already been ${app.status}.`);

  const status = decision.toLowerCase() === 'approved' || decision.toLowerCase() === 'approve' ? 'approved' : 'denied';
  await query(
    `UPDATE applications
     SET status = $1, reviewer_id = $2, reviewer_tag = $3, decision_reason = $4, reviewed_at = NOW()
     WHERE id = $5`,
    [status, reviewerId, reviewerTag, reason, appId]
  );

  // Assign accepted role if approved and configured
  if (status === 'approved' && app.type_id && client.isReady()) {
    const typeRes = await query('SELECT accepted_role_id FROM application_types WHERE id = $1', [app.type_id]);
    const roleId = typeRes.rows[0]?.accepted_role_id;
    if (roleId) {
      const guild = await client.guilds.fetch(guildId).catch(() => null);
      const member = guild ? await guild.members.fetch(app.applicant_id).catch(() => null) : null;
      if (member) await member.roles.add(roleId, `Application #${appId} approved`).catch(() => null);
    }
  }

  // Update review message in Discord
  if (client.isReady() && app.review_channel_id && app.review_message_id) {
    const ch = await client.channels.fetch(app.review_channel_id).catch(() => null);
    const msg = ch ? await ch.messages.fetch(app.review_message_id).catch(() => null) : null;
    if (msg) {
      const updatedEmbed = brandEmbed({
        title: `Application #${app.id} • ${app.type_name} (${status.toUpperCase()})`,
        color: status === 'approved' ? '#16A34A' : '#DC2626',
        fields: [
          { name: 'Applicant', value: `<@${app.applicant_id}> (${app.applicant_tag})`, inline: true },
          { name: 'Decision', value: status.toUpperCase(), inline: true },
          { name: 'Reviewer', value: `<@${reviewerId}>`, inline: true },
          { name: 'Decision Reason', value: reason || 'No reason provided', inline: false },
          ...(Array.isArray(app.answers) ? app.answers.map((a) => ({ name: a.question, value: a.answer || 'N/A', inline: false })) : []),
        ],
      });
      await msg.edit({ embeds: [updatedEmbed], components: [] }).catch(() => null);
    }
  }

  // Notify applicant
  if (client.isReady()) {
    const user = await client.users.fetch(app.applicant_id).catch(() => null);
    if (user) {
      await user
        .send({
          embeds: [
            brandEmbed({
              title: `Application ${status === 'approved' ? 'Approved' : 'Denied'} • Toronto Roleplay`,
              description: `Your **${app.type_name}** application (#${app.id}) has been **${status}**.`,
              color: status === 'approved' ? '#16A34A' : '#DC2626',
              fields: [
                { name: 'Reviewer', value: reviewerTag, inline: true },
                { name: 'Reason', value: reason || 'No reason provided', inline: false },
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
    action: `APPLICATION_${status.toUpperCase()}`,
    targetId: String(appId),
    details: { applicantId: app.applicant_id, typeName: app.type_name, reason },
  });

  return { ...app, status, reviewer_id: reviewerId, reviewer_tag: reviewerTag, decision_reason: reason };
}

module.exports = {
  reviewApplication,
  data: new SlashCommandBuilder()
    .setName('application')
    .setDescription('Application panels and submission review')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Create an application type and post its Apply panel')
        .addChannelOption((opt) => opt.setName('channel').setDescription('Channel to post the application panel').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addChannelOption((opt) => opt.setName('review_channel').setDescription('Channel where staff review submitted applications').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((opt) => opt.setName('type').setDescription('Application type name (e.g., Staff Application)').setRequired(true))
        .addStringOption((opt) => opt.setName('description').setDescription('Panel description shown to applicants').setRequired(true))
        .addStringOption((opt) => opt.setName('questions').setDescription('Up to 5 questions separated by | (pipe)').setRequired(true))
        .addChannelOption((opt) => opt.setName('submission_channel').setDescription('Optional channel to log application submissions').addChannelTypes(ChannelType.GuildText))
        .addRoleOption((opt) => opt.setName('accepted_role').setDescription('Optional role granted automatically when approved'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('review')
        .setDescription('Approve or deny a pending application by ID')
        .addIntegerOption((opt) => opt.setName('application_id').setDescription('Application ID number').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('decision')
            .setDescription('Approve or deny')
            .setRequired(true)
            .addChoices({ name: 'Approve', value: 'approved' }, { name: 'Deny', value: 'denied' })
        )
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for decision').setRequired(true))
    ),

  async execute(interaction, client, serverConfig) {
    if (!hasManagementRole(interaction.member, serverConfig)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can configure or review applications.')], ephemeral: true });
    }

    const sub = interaction.options.getSubcommand();
    await interaction.deferReply({ ephemeral: true });

    if (sub === 'setup') {
      const panelCh = interaction.options.getChannel('channel', true);
      const reviewCh = interaction.options.getChannel('review_channel', true);
      const submissionCh = interaction.options.getChannel('submission_channel');
      const typeName = interaction.options.getString('type', true);
      const description = interaction.options.getString('description', true);
      const rawQuestions = interaction.options.getString('questions', true);
      const acceptedRole = interaction.options.getRole('accepted_role');

      const questions = rawQuestions
        .split('|')
        .map((q) => q.trim())
        .filter(Boolean)
        .slice(0, 5);

      if (questions.length === 0) {
        return interaction.editReply({ embeds: [errorEmbed('Invalid Questions', 'Provide at least 1 question (separate multiple questions with `|`).')] });
      }

      const res = await query(
        `INSERT INTO application_types (guild_id, name, description, questions, panel_channel_id, submission_channel_id, review_channel_id, accepted_role_id)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
         RETURNING *`,
        [
          interaction.guildId,
          typeName,
          description,
          JSON.stringify(questions),
          panelCh.id,
          submissionCh?.id || null,
          reviewCh.id,
          acceptedRole?.id || null,
        ]
      );

      const appType = res.rows[0];
      const panelEmbed = brandEmbed({
        title: `📝 ${typeName}`,
        description,
        color: serverConfig.embed_color || '#1E3A8A',
        fields: [
          { name: 'Questions', value: questions.map((q, i) => `**${i + 1}.** ${q}`).join('\n') },
        ],
      });

      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`app:apply:${appType.id}`).setLabel(`Apply for ${typeName.slice(0, 40)}`).setEmoji('📨').setStyle(ButtonStyle.Primary)
      );

      const sent = await panelCh.send({ embeds: [panelEmbed], components: [row] });
      await query('UPDATE application_types SET panel_message_id = $1 WHERE id = $2', [sent.id, appType.id]);

      await logAudit({
        guildId: interaction.guildId,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
        action: 'APPLICATION_SETUP',
        targetId: String(appType.id),
        details: { typeName, questions },
      });

      return interaction.editReply({
        embeds: [successEmbed('Application Panel Created', `**${typeName}** panel posted in <#${panelCh.id}> (ID #${appType.id}).`)],
      });
    }

    if (sub === 'review') {
      const appId = interaction.options.getInteger('application_id', true);
      const decision = interaction.options.getString('decision', true);
      const reason = interaction.options.getString('reason', true);

      try {
        const result = await reviewApplication({
          client,
          guildId: interaction.guildId,
          appId,
          decision,
          reason,
          reviewerId: interaction.user.id,
          reviewerTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('Application Reviewed', `Application **#${result.id}** was **${result.status}** and the applicant was notified.`)],
        });
      } catch (err) {
        return interaction.editReply({ embeds: [errorEmbed('Review Error', err.message)] });
      }
    }
  },
};
