const { SlashCommandBuilder, ChannelType, PermissionsBitField } = require('discord.js');
const ticketService = require('../../services/ticketService');
const { updateServerConfig, getServerConfig } = require('../../services/configService');
const { hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Support ticket system')
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Configure the ticket system and send the ticket panel')
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('Channel to post the ticket panel').addChannelTypes(ChannelType.GuildText).setRequired(true)
        )
        .addChannelOption((opt) =>
          opt.setName('category').setDescription('Category for private ticket channels').addChannelTypes(ChannelType.GuildCategory)
        )
        .addRoleOption((opt) => opt.setName('support_role').setDescription('Role allowed to view and handle tickets'))
        .addChannelOption((opt) =>
          opt.setName('log_channel').setDescription('Channel for ticket logs and transcripts').addChannelTypes(ChannelType.GuildText)
        )
        .addBooleanOption((opt) => opt.setName('prevent_duplicate').setDescription('Prevent users from opening multiple tickets'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('open')
        .setDescription('Open a private support ticket')
        .addStringOption((opt) =>
          opt
            .setName('category')
            .setDescription('Ticket category')
            .addChoices(
              { name: 'General Support', value: 'General Support' },
              { name: 'Staff Report', value: 'Staff Report' },
              { name: 'Ban Appeal', value: 'Ban Appeal' },
              { name: 'Management Inquiry', value: 'Management Inquiry' }
            )
        )
        .addStringOption((opt) => opt.setName('reason').setDescription('Brief reason for opening this ticket'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('close')
        .setDescription('Close the current ticket channel and save its transcript')
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for closing'))
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Add a member to the current ticket channel')
        .addUserOption((opt) => opt.setName('member').setDescription('Member to add').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Remove a member from the current ticket channel')
        .addUserOption((opt) => opt.setName('member').setDescription('Member to remove').setRequired(true))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'setup') {
      if (!hasManagementRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can set up tickets.')], ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const panelChannel = interaction.options.getChannel('channel', true);
      const category = interaction.options.getChannel('category');
      const supportRole = interaction.options.getRole('support_role');
      const logChannel = interaction.options.getChannel('log_channel');
      const preventDuplicate = interaction.options.getBoolean('prevent_duplicate');

      const updates = {};
      if (category) updates.ticket_category_id = category.id;
      if (supportRole) updates.ticket_support_role_id = supportRole.id;
      if (logChannel) updates.ticket_log_channel_id = logChannel.id;
      if (preventDuplicate !== null) updates.ticket_prevent_duplicate = preventDuplicate;

      const updatedCfg = Object.keys(updates).length > 0 ? await updateServerConfig(interaction.guildId, updates) : await getServerConfig(interaction.guildId);
      const panelPayload = ticketService.buildTicketPanel(updatedCfg);
      await panelChannel.send(panelPayload);

      return interaction.editReply({
        embeds: [successEmbed('Ticket Panel Created', `Ticket panel posted in <#${panelChannel.id}> and settings saved.`)],
      });
    }

    if (sub === 'open') {
      await interaction.deferReply({ ephemeral: true });
      try {
        const category = interaction.options.getString('category') || 'General Support';
        const reason = interaction.options.getString('reason') || 'No reason provided';
        const { ticket, channel } = await ticketService.openTicket({
          client,
          guild: interaction.guild,
          user: interaction.user,
          category,
          reason,
        });
        return interaction.editReply({
          embeds: [successEmbed('Ticket Opened', `Your ticket **${ticket.ticket_code}** has been created: <#${channel.id}>`)],
        });
      } catch (err) {
        return interaction.editReply({ embeds: [errorEmbed('Cannot Open Ticket', err.message)] });
      }
    }

    if (sub === 'close') {
      await interaction.deferReply();
      try {
        const reason = interaction.options.getString('reason') || 'Closed by user';
        await interaction.editReply({
          embeds: [successEmbed('Closing Ticket', 'Generating transcript and deleting channel in 5 seconds...')],
        });
        await ticketService.closeTicket({
          client,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          closedById: interaction.user.id,
          closedByTag: interaction.user.tag,
          reason,
        });
      } catch (err) {
        return interaction.editReply({ embeds: [errorEmbed('Ticket Error', err.message)] });
      }
    }

    if (sub === 'add' || sub === 'remove') {
      if (!hasStaffRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff can add or remove ticket members.')], ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser('member', true);
      try {
        if (sub === 'add') {
          await ticketService.addMemberToTicket(interaction.channel, target.id);
          return interaction.editReply({ embeds: [successEmbed('Member Added', `<@${target.id}> has been added to this ticket.`)] });
        } else {
          await ticketService.removeMemberFromTicket(interaction.channel, target.id);
          return interaction.editReply({ embeds: [successEmbed('Member Removed', `<@${target.id}> has been removed from this ticket.`)] });
        }
      } catch (err) {
        return interaction.editReply({ embeds: [errorEmbed('Ticket Error', err.message)] });
      }
    }
  },
};
