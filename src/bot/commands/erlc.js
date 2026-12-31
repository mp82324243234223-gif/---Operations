const { SlashCommandBuilder } = require('discord.js');
const erlcApi = require('../../services/erlcApi');
const { hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { logAudit } = require('../../services/auditService');
const { infoEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('erlc')
    .setDescription('Live ER:LC private server integration')
    .addSubcommand((sub) => sub.setName('statistics').setDescription('View live ER:LC server statistics'))
    .addSubcommand((sub) => sub.setName('players').setDescription('View players currently in the ER:LC server'))
    .addSubcommand((sub) => sub.setName('vehicles').setDescription('View vehicles currently spawned in the ER:LC server'))
    .addSubcommand((sub) => sub.setName('killlogs').setDescription('View recent ER:LC kill logs'))
    .addSubcommand((sub) => sub.setName('joinlogs').setDescription('View recent ER:LC join/leave logs'))
    .addSubcommand((sub) =>
      sub
        .setName('command')
        .setDescription('Execute a remote command in the ER:LC server')
        .addStringOption((opt) => opt.setName('command').setDescription('Command to execute (e.g., :h Server restart soon)').setRequired(true))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'command') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can execute remote ER:LC commands.')], ephemeral: true });
      }
    } else if (!hasStaffRole(interaction.member, serverConfig)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can inspect ER:LC server data.')], ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: sub === 'command' });

    try {
      if (sub === 'statistics') {
        const stats = await erlcApi.getStatistics();
        return interaction.editReply({
          embeds: [
            infoEmbed(`ER:LC Server Statistics • ${stats.Name || 'Toronto Roleplay'}`, null, [
              { name: 'Players', value: `**${stats.CurrentPlayers ?? 0} / ${stats.MaxPlayers ?? 40}**`, inline: true },
              { name: 'Join Key', value: stats.JoinKey ? `\`${stats.JoinKey}\`` : 'N/A', inline: true },
              { name: 'Account Verified Req', value: stats.AccVerifiedReq || 'Unknown', inline: true },
              { name: 'Team Balance', value: stats.TeamBalance ? 'Enabled' : 'Disabled', inline: true },
              { name: 'Owner ID', value: stats.OwnerId ? `\`${stats.OwnerId}\`` : 'Unknown', inline: true },
            ]),
          ],
        });
      }

      if (sub === 'players') {
        const data = await erlcApi.getPlayers();
        const lines = data.players.slice(0, 25).map((p) => {
          const team = p.Team || 'Civilian';
          const callsign = p.Callsign ? ` [${p.Callsign}]` : '';
          return `• **${p.Player}** — ${team}${callsign}${p.Permission && p.Permission !== 'Normal' ? ` (${p.Permission})` : ''}`;
        });
        return interaction.editReply({
          embeds: [
            infoEmbed(
              `ER:LC Online Players (${data.currentPlayers}/${data.maxPlayers})`,
              lines.length > 0 ? lines.join('\n') : 'No players currently in the server.',
              data.queue.length > 0 ? [{ name: 'Queue', value: `${data.queue.length} player(s) waiting`, inline: true }] : []
            ),
          ],
        });
      }

      if (sub === 'vehicles') {
        const data = await erlcApi.getVehicles();
        const lines = data.vehicles.slice(0, 25).map((v) => `• **${v.Name}** — Owner: ${v.Owner} (${v.Texture || 'Default'})`);
        return interaction.editReply({
          embeds: [
            infoEmbed(`ER:LC Spawned Vehicles (${data.vehicles.length})`, lines.length > 0 ? lines.join('\n') : 'No vehicles currently spawned.'),
          ],
        });
      }

      if (sub === 'killlogs') {
        const data = await erlcApi.getKillLogs();
        const lines = data.killLogs
          .slice(0, 15)
          .map((k) => `• **${k.Killer}** killed **${k.Killed}** (<t:${Math.floor(k.Timestamp)}:R>)`);
        return interaction.editReply({
          embeds: [infoEmbed('ER:LC Kill Logs', lines.length > 0 ? lines.join('\n') : 'No recent kill logs.')],
        });
      }

      if (sub === 'joinlogs') {
        const data = await erlcApi.getJoinLogs();
        const lines = data.joinLogs
          .slice(0, 15)
          .map((j) => `• ${j.Join ? '🟢 Joined' : '🔴 Left'}: **${j.Player}** (<t:${Math.floor(j.Timestamp)}:R>)`);
        return interaction.editReply({
          embeds: [infoEmbed('ER:LC Join Logs', lines.length > 0 ? lines.join('\n') : 'No recent join logs.')],
        });
      }

      if (sub === 'command') {
        const cmd = interaction.options.getString('command', true);
        await erlcApi.executeCommand(cmd);
        await logAudit({
          guildId: interaction.guildId,
          actorId: interaction.user.id,
          actorTag: interaction.user.tag,
          action: 'ERLC_REMOTE_COMMAND',
          details: { command: cmd },
        });
        return interaction.editReply({
          embeds: [successEmbed('ER:LC Command Executed', `Command \`${cmd.startsWith(':') ? cmd : `:${cmd}`}\` sent to ER:LC server.`)],
        });
      }
    } catch (err) {
      return interaction.editReply({
        embeds: [errorEmbed('ER:LC API Error', err.message || 'Unable to communicate with ER:LC API.')],
      });
    }
  },
};
