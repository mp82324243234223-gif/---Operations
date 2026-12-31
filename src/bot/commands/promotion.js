const { SlashCommandBuilder } = require('discord.js');
const { hasManagementRole } = require('../utils/permissions');
const { promoteStaff } = require('../../services/staffService');
const { successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('promotion')
    .setDescription('Grant staff promotions')
    .addSubcommand((sub) =>
      sub
        .setName('grant')
        .setDescription('Grant a promotion to a staff member')
        .addUserOption((opt) => opt.setName('member').setDescription('Staff member to promote').setRequired(true))
        .addStringOption((opt) => opt.setName('new_rank').setDescription('New staff rank title').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for promotion').setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Discord role to assign automatically').setRequired(false))
    ),

  async execute(interaction, client, serverConfig) {
    if (!hasManagementRole(interaction.member, serverConfig)) {
      return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can grant promotions.')], ephemeral: true });
    }

    await interaction.deferReply();
    const target = interaction.options.getUser('member', true);
    const newRank = interaction.options.getString('new_rank', true);
    const reason = interaction.options.getString('reason', true);
    const role = interaction.options.getRole('role');

    const result = await promoteStaff({
      client,
      guildId: interaction.guildId,
      targetUser: target,
      newRank,
      reason,
      roleId: role?.id || null,
      promoterId: interaction.user.id,
      promoterTag: interaction.user.tag,
    });

    await interaction.editReply({
      embeds: [
        successEmbed('Promotion Granted', `<@${target.id}> has been promoted from **${result.oldRank}** to **${result.newRank}**.`, [
          { name: 'Role Assigned', value: role ? (result.roleAssigned ? `<@&${role.id}>` : 'Failed (check bot role position)') : 'None', inline: true },
          { name: 'DM Delivered', value: result.dmSent ? 'Yes' : 'No', inline: true },
          { name: 'Reason', value: reason, inline: false },
        ]),
      ],
    });
  },
};
