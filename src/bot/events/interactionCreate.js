const {
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');
const { query } = require('../../db/pool');
const { getServerConfig } = require('../../services/configService');
const { logAudit } = require('../../services/auditService');
const { checkCommandAccess, hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { brandEmbed, successEmbed, errorEmbed } = require('../utils/embeds');
const sessionService = require('../../services/sessionService');
const ticketService = require('../../services/ticketService');
const { reviewApplication } = require('../commands/application');
const { submitLoaRequest, reviewLoaRequest } = require('../commands/loa');
const { getSuggestionCounts, buildSuggestionEmbed, buildSuggestionRow } = require('../commands/suggest');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction, client) {
    try {
      if (!interaction.guildId) {
        if (interaction.isRepliable()) {
          return interaction.reply({ content: 'OPERATIONS commands must be used inside the Toronto Roleplay server.', ephemeral: true });
        }
        return;
      }

      const serverConfig = await getServerConfig(interaction.guildId);

      // 1. SLASH COMMANDS
      if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;

        const access = await checkCommandAccess(interaction, interaction.commandName, serverConfig);
        if (!access.allowed) {
          return interaction.reply({ embeds: [errorEmbed('Command Restricted', access.reason)], ephemeral: true });
        }

        await command.execute(interaction, client, serverConfig);
        return;
      }

      // 2. BUTTON INTERACTIONS
      if (interaction.isButton()) {
        const parts = interaction.customId.split(':');
        const scope = parts[0];

        // Session Vote Button
        if (scope === 'session' && parts[1] === 'vote') {
          const sessionId = Number(parts[2]);
          await interaction.deferReply({ ephemeral: true });
          try {
            const res = await sessionService.toggleSessionVote({
              client,
              guildId: interaction.guildId,
              sessionId,
              userId: interaction.user.id,
              userTag: interaction.user.tag,
            });
            return interaction.editReply({
              embeds: [
                successEmbed(
                  res.added ? 'Vote Added' : 'Vote Removed',
                  `Your vote was **${res.added ? 'added' : 'removed'}**. Total votes: **${res.voteCount}**.\nRemaining vote actions for this session: **${res.remainingActions}**`
                ),
              ],
            });
          } catch (err) {
            return interaction.editReply({ embeds: [errorEmbed('Voting Unavailable', err.message)] });
          }
        }

        // Ticket Panel Open Button
        if (scope === 'ticket' && parts[1] === 'open') {
          const category = parts.slice(2).join(':') || 'General Support';
          await interaction.deferReply({ ephemeral: true });
          try {
            const { ticket, channel } = await ticketService.openTicket({
              client,
              guild: interaction.guild,
              user: interaction.user,
              category,
              reason: `Opened via ${category} button`,
            });
            return interaction.editReply({
              embeds: [successEmbed('Ticket Created', `Ticket **${ticket.ticket_code}** opened: <#${channel.id}>`)],
            });
          } catch (err) {
            return interaction.editReply({ embeds: [errorEmbed('Cannot Open Ticket', err.message)] });
          }
        }

        // Ticket Claim Button
        if (scope === 'ticket' && parts[1] === 'claim') {
          if (!hasStaffRole(interaction.member, serverConfig)) {
            return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can claim tickets.')], ephemeral: true });
          }
          await interaction.deferReply();
          try {
            const ticket = await ticketService.claimTicket({
              guildId: interaction.guildId,
              channel: interaction.channel,
              user: interaction.user,
            });
            await interaction.message.edit({ components: [ticketService.buildTicketControlsRow(true)] }).catch(() => null);
            return interaction.editReply({
              embeds: [successEmbed('Ticket Claimed', `<@${interaction.user.id}> has claimed **${ticket.ticket_code}**.`)],
            });
          } catch (err) {
            return interaction.editReply({ embeds: [errorEmbed('Claim Failed', err.message)] });
          }
        }

        // Ticket Close Button (opens modal for close reason)
        if (scope === 'ticket' && parts[1] === 'close') {
          const modal = new ModalBuilder().setCustomId('ticket:close_modal').setTitle('Close Ticket');
          modal.addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('close_reason')
                .setLabel('Reason for closing this ticket')
                .setStyle(TextInputStyle.Short)
                .setRequired(false)
                .setValue('Issue resolved')
                .setMaxLength(250)
            )
          );
          return interaction.showModal(modal);
        }

        // Application Apply Button
        if (scope === 'app' && parts[1] === 'apply') {
          const typeId = Number(parts[2]);
          const res = await query('SELECT * FROM application_types WHERE id = $1 AND guild_id = $2 AND enabled = TRUE', [
            typeId,
            interaction.guildId,
          ]);
          if (res.rows.length === 0) {
            return interaction.reply({ embeds: [errorEmbed('Unavailable', 'This application type is currently closed.')], ephemeral: true });
          }
          const appType = res.rows[0];
          const questions = Array.isArray(appType.questions) ? appType.questions.slice(0, 5) : [];

          const modal = new ModalBuilder().setCustomId(`app:submit_modal:${appType.id}`).setTitle(appType.name.slice(0, 45));
          questions.forEach((q, idx) => {
            modal.addComponents(
              new ActionRowBuilder().addComponents(
                new TextInputBuilder()
                  .setCustomId(`q_${idx}`)
                  .setLabel(q.slice(0, 45))
                  .setStyle(TextInputStyle.Paragraph)
                  .setRequired(true)
                  .setMaxLength(1000)
              )
            );
          });
          return interaction.showModal(modal);
        }

        // Application Approve/Deny Buttons
        if (scope === 'app' && (parts[1] === 'approve' || parts[1] === 'deny')) {
          if (!hasManagementRole(interaction.member, serverConfig)) {
            return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can review applications.')], ephemeral: true });
          }
          const decision = parts[1];
          const appId = Number(parts[2]);
          const modal = new ModalBuilder()
            .setCustomId(`app:decision_modal:${decision}:${appId}`)
            .setTitle(`${decision === 'approve' ? 'Approve' : 'Deny'} Application #${appId}`);
          modal.addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('decision_reason')
                .setLabel('Decision Reason')
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
                .setMaxLength(500)
            )
          );
          return interaction.showModal(modal);
        }

        // LOA Approve/Deny Buttons
        if (scope === 'loa' && (parts[1] === 'approve' || parts[1] === 'deny')) {
          if (!hasManagementRole(interaction.member, serverConfig)) {
            return interaction.reply({
              embeds: [errorEmbed('Permission Denied', 'Only Management Team and higher authorized management can approve or deny LOAs.')],
              ephemeral: true,
            });
          }
          const action = parts[1];
          const loaId = Number(parts[2]);
          const modal = new ModalBuilder()
            .setCustomId(`loa:decision_modal:${action}:${loaId}`)
            .setTitle(`${action === 'approve' ? 'Approve' : 'Deny'} LOA #${loaId}`);
          modal.addComponents(
            new ActionRowBuilder().addComponents(
              new TextInputBuilder()
                .setCustomId('decision_reason')
                .setLabel('Decision Note (optional)')
                .setStyle(TextInputStyle.Short)
                .setRequired(false)
                .setMaxLength(300)
            )
          );
          return interaction.showModal(modal);
        }

        // Suggestion Upvote/Downvote Buttons
        if (scope === 'suggest' && (parts[1] === 'up' || parts[1] === 'down')) {
          const voteType = parts[1];
          const suggestionId = Number(parts[2]);
          await interaction.deferReply({ ephemeral: true });

          const sugRes = await query('SELECT * FROM suggestions WHERE id = $1 AND guild_id = $2', [suggestionId, interaction.guildId]);
          if (sugRes.rows.length === 0) {
            return interaction.editReply({ embeds: [errorEmbed('Not Found', 'Suggestion no longer exists.')] });
          }
          const suggestion = sugRes.rows[0];
          if (suggestion.status !== 'pending') {
            return interaction.editReply({ embeds: [errorEmbed('Closed', 'Voting is closed because this suggestion has already been reviewed.')] });
          }

          const existing = await query('SELECT vote_type FROM suggestion_votes WHERE suggestion_id = $1 AND user_id = $2', [
            suggestionId,
            interaction.user.id,
          ]);

          let statusMsg = '';
          if (existing.rows.length > 0 && existing.rows[0].vote_type === voteType) {
            await query('DELETE FROM suggestion_votes WHERE suggestion_id = $1 AND user_id = $2', [suggestionId, interaction.user.id]);
            statusMsg = 'Your vote was removed.';
          } else {
            await query(
              `INSERT INTO suggestion_votes (suggestion_id, user_id, vote_type)
               VALUES ($1, $2, $3)
               ON CONFLICT (suggestion_id, user_id) DO UPDATE SET vote_type = $3`,
              [suggestionId, interaction.user.id, voteType]
            );
            statusMsg = `Recorded your **${voteType === 'up' ? 'Upvote' : 'Downvote'}**.`;
          }

          const counts = await getSuggestionCounts(suggestionId);
          await interaction.message
            .edit({
              embeds: [buildSuggestionEmbed(suggestion, counts, serverConfig)],
              components: [buildSuggestionRow(suggestionId, counts, false)],
            })
            .catch(() => null);

          return interaction.editReply({ embeds: [successEmbed('Vote Updated', statusMsg)] });
        }
      }

      // 3. MODAL SUBMISSIONS
      if (interaction.isModalSubmit()) {
        const parts = interaction.customId.split(':');

        // Ticket Close Modal
        if (interaction.customId === 'ticket:close_modal') {
          const reason = interaction.fields.getTextInputValue('close_reason')?.trim() || 'Issue resolved';
          await interaction.reply({ embeds: [successEmbed('Closing Ticket', 'Saving transcript and deleting channel in 5 seconds...')] });
          try {
            await ticketService.closeTicket({
              client,
              guildId: interaction.guildId,
              channelId: interaction.channelId,
              closedById: interaction.user.id,
              closedByTag: interaction.user.tag,
              reason,
            });
          } catch (err) {
            await interaction.followUp({ embeds: [errorEmbed('Ticket Error', err.message)], ephemeral: true }).catch(() => null);
          }
          return;
        }

        // LOA Submit Modal
        if (interaction.customId === 'loa:submit_modal') {
          await interaction.deferReply({ ephemeral: true });
          const startDate = interaction.fields.getTextInputValue('start_date').trim();
          const endDate = interaction.fields.getTextInputValue('end_date').trim();
          const reason = interaction.fields.getTextInputValue('reason').trim();

          try {
            const loa = await submitLoaRequest({
              client,
              guild: interaction.guild,
              user: interaction.user,
              startDate,
              endDate,
              reason,
            });
            return interaction.editReply({
              embeds: [successEmbed('LOA Submitted', `Your Leave of Absence request (**#${loa.id}**) has been sent to Management Team for review.`)],
            });
          } catch (err) {
            return interaction.editReply({ embeds: [errorEmbed('LOA Failed', err.message)] });
          }
        }

        // LOA Decision Modal
        if (parts[0] === 'loa' && parts[1] === 'decision_modal') {
          if (!hasManagementRole(interaction.member, serverConfig)) {
            return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Not authorized.')], ephemeral: true });
          }
          await interaction.deferReply({ ephemeral: true });
          const action = parts[2];
          const loaId = Number(parts[3]);
          const reason = interaction.fields.getTextInputValue('decision_reason')?.trim() || 'Reviewed by Management Team';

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
              embeds: [successEmbed('LOA Reviewed', `LOA **#${result.id}** was **${result.status}** and the requester was notified.`)],
            });
          } catch (err) {
            return interaction.editReply({ embeds: [errorEmbed('LOA Error', err.message)] });
          }
        }

        // Application Submit Modal
        if (parts[0] === 'app' && parts[1] === 'submit_modal') {
          await interaction.deferReply({ ephemeral: true });
          const typeId = Number(parts[2]);
          const typeRes = await query('SELECT * FROM application_types WHERE id = $1 AND guild_id = $2', [typeId, interaction.guildId]);
          if (typeRes.rows.length === 0) {
            return interaction.editReply({ embeds: [errorEmbed('Unavailable', 'Application type no longer exists.')] });
          }
          const appType = typeRes.rows[0];
          const questions = Array.isArray(appType.questions) ? appType.questions.slice(0, 5) : [];
          const answers = questions.map((q, idx) => ({
            question: q,
            answer: interaction.fields.getTextInputValue(`q_${idx}`).trim(),
          }));

          const insertRes = await query(
            `INSERT INTO applications (guild_id, type_id, type_name, applicant_id, applicant_tag, answers, status, review_channel_id)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'pending', $7)
             RETURNING *`,
            [interaction.guildId, appType.id, appType.name, interaction.user.id, interaction.user.tag, JSON.stringify(answers), appType.review_channel_id]
          );
          const application = insertRes.rows[0];

          const reviewEmbed = brandEmbed({
            title: `📋 New Application #${application.id} • ${appType.name}`,
            color: '#D97706',
            fields: [
              { name: 'Applicant', value: `<@${interaction.user.id}> (${interaction.user.tag})`, inline: true },
              { name: 'Status', value: '🟡 Pending', inline: true },
              ...answers.map((a) => ({ name: a.question, value: a.answer || 'N/A', inline: false })),
            ],
          });

          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`app:approve:${application.id}`).setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId(`app:deny:${application.id}`).setLabel('Deny').setEmoji('❌').setStyle(ButtonStyle.Danger)
          );

          const reviewChId = appType.review_channel_id || serverConfig.application_review_channel_id;
          if (reviewChId) {
            const reviewCh = await client.channels.fetch(reviewChId).catch(() => null);
            if (reviewCh && reviewCh.isTextBased()) {
              const sent = await reviewCh.send({ embeds: [reviewEmbed], components: [row] });
              await query('UPDATE applications SET review_channel_id = $1, review_message_id = $2 WHERE id = $3', [
                reviewChId,
                sent.id,
                application.id,
              ]);
            }
          }

          const subChId = appType.submission_channel_id || serverConfig.application_submission_channel_id;
          if (subChId) {
            const subCh = await client.channels.fetch(subChId).catch(() => null);
            if (subCh && subCh.isTextBased()) {
              await subCh
                .send({
                  embeds: [
                    brandEmbed({
                      title: `Application Submitted • #${application.id}`,
                      description: `<@${interaction.user.id}> submitted a **${appType.name}** application.`,
                      color: serverConfig.embed_color || '#1E3A8A',
                    }),
                  ],
                })
                .catch(() => null);
            }
          }

          await logAudit({
            guildId: interaction.guildId,
            actorId: interaction.user.id,
            actorTag: interaction.user.tag,
            action: 'APPLICATION_SUBMIT',
            targetId: String(application.id),
            details: { typeName: appType.name },
          });

          return interaction.editReply({
            embeds: [successEmbed('Application Submitted', `Your **${appType.name}** application (#${application.id}) has been submitted for review.`)],
          });
        }

        // Application Decision Modal
        if (parts[0] === 'app' && parts[1] === 'decision_modal') {
          if (!hasManagementRole(interaction.member, serverConfig)) {
            return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Not authorized.')], ephemeral: true });
          }
          await interaction.deferReply({ ephemeral: true });
          const decision = parts[2];
          const appId = Number(parts[3]);
          const reason = interaction.fields.getTextInputValue('decision_reason').trim();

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
      }
    } catch (err) {
      console.error('[InteractionCreate] Unhandled interaction error:', err);
      const replyPayload = {
        embeds: [errorEmbed('Unexpected Error', err.message || 'An unexpected error occurred while processing this interaction.')],
        ephemeral: true,
      };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(replyPayload).catch(() => null);
      } else if (interaction.isRepliable()) {
        await interaction.reply(replyPayload).catch(() => null);
      }
    }
  },
};
