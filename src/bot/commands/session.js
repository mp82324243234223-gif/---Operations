const { SlashCommandBuilder, ChannelType, PermissionsBitField } = require('discord.js');
const sessionService = require('../../services/sessionService');
const { hasStaffRole } = require('../utils/permissions');
const { successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('session')
    .setDescription('Manage Toronto Roleplay ER:LC sessions')
    .addSubcommand((sub) =>
      sub
        .setName('start')
        .setDescription('Start a new ER:LC session with live player count updates')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel to post the session announcement (defaults to configured session channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('vote')
        .setDescription('Create a session voting announcement for the active session')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel to post the vote announcement')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('full')
        .setDescription('Announce that the ER:LC server is full')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel to send the announcement')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName('low')
        .setDescription('Announce that the ER:LC server population is low')
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Channel to send the announcement')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('shutdown').setDescription('End the active session, stop auto updates, and close voting')
    ),

  async execute(interaction, client, serverConfig) {
    if (!hasStaffRole(interaction.member, serverConfig) && !interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return interaction.reply({
        embeds: [errorEmbed('Permission Denied', 'Only authorized staff members can manage sessions.')],
        ephemeral: true,
      });
    }

    await interaction.deferReply({ ephemeral: true });
    const sub = interaction.options.getSubcommand();
    const channel = interaction.options.getChannel('channel');

    try {
      if (sub === 'start') {
        const { session, metrics } = await sessionService.startSession({
          client,
          guildId: interaction.guildId,
          channelId: channel?.id || interaction.channelId,
          hostId: interaction.user.id,
          hostTag: interaction.user.tag,
        });
        const countStr = metrics.available ? `${metrics.players}/${metrics.maxPlayers}` : 'ER:LC API offline/unavailable';
        return interaction.editReply({
          embeds: [
            successEmbed('Session Started', `Session **#${session.id}** is now active in <#${session.channel_id}>.\nLive Player Count: **${countStr}** (updating every 30s).`),
          ],
        });
      }

      if (sub === 'vote') {
        const { session } = await sessionService.createVoteAnnouncement({
          client,
          guildId: interaction.guildId,
          channelId: channel?.id || interaction.channelId,
          actorId: interaction.user.id,
          actorTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('Session Vote Created', `Vote announcement posted for Session **#${session.id}**.`)],
        });
      }

      if (sub === 'full') {
        const { session } = await sessionService.announceSessionFull({
          client,
          guildId: interaction.guildId,
          channelId: channel?.id || interaction.channelId,
          actorId: interaction.user.id,
          actorTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('Server Full Announced', `Session **#${session.id}** marked as Full.`)],
        });
      }

      if (sub === 'low') {
        const { session } = await sessionService.announceSessionLow({
          client,
          guildId: interaction.guildId,
          channelId: channel?.id || interaction.channelId,
          actorId: interaction.user.id,
          actorTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('Low Population Announced', `Session **#${session.id}** marked as Low Population.`)],
        });
      }

      if (sub === 'shutdown') {
        const ended = await sessionService.shutdownSession({
          client,
          guildId: interaction.guildId,
          endedBy: interaction.user.id,
          endedByTag: interaction.user.tag,
        });
        return interaction.editReply({
          embeds: [successEmbed('Session Shut Down', `Session **#${ended.id}** has ended, live updates stopped, and voting closed.`)],
        });
      }
    } catch (err) {
      return interaction.editReply({ embeds: [errorEmbed('Session Error', err.message)] });
    }
  },
};
