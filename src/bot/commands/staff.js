const { SlashCommandBuilder } = require('discord.js');
const { hasManagementRole, hasStaffRole } = require('../utils/permissions');
const { getStaffProfileDetails, addStaffRecord, promoteStaff } = require('../../services/staffService');
const { infoEmbed, successEmbed, errorEmbed } = require('../utils/embeds');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('staff')
    .setDescription('Staff profiles, records, and promotions')
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('View a staff member profile, rank, promotions, infractions, and records')
        .addUserOption((opt) => opt.setName('member').setDescription('Staff member').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('record')
        .setDescription('Add a staff note or activity record')
        .addUserOption((opt) => opt.setName('member').setDescription('Staff member').setRequired(true))
        .addStringOption((opt) =>
          opt
            .setName('type')
            .setDescription('Record type')
            .setRequired(true)
            .addChoices({ name: 'Staff Note', value: 'note' }, { name: 'Activity Record', value: 'activity' })
        )
        .addStringOption((opt) => opt.setName('content').setDescription('Note or activity details').setRequired(true))
    )
    .addSubcommand((sub) =>
      sub
        .setName('promote')
        .setDescription('Promote a staff member and announce it')
        .addUserOption((opt) => opt.setName('member').setDescription('Staff member').setRequired(true))
        .addStringOption((opt) => opt.setName('new_rank').setDescription('New rank title').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for promotion').setRequired(true))
        .addRoleOption((opt) => opt.setName('role').setDescription('Discord role to assign').setRequired(false))
    ),

  async execute(interaction, client, serverConfig) {
    const sub = interaction.options.getSubcommand();

    if (sub === 'view') {
      if (!hasStaffRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only staff members can view staff profiles.')], ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser('member', true);
      const data = await getStaffProfileDetails(interaction.guildId, target.id);

      if (!data.profile) {
        return interaction.editReply({
          embeds: [infoEmbed(`Staff Profile • ${target.tag}`, 'No staff profile exists yet for this user. Promote them or add a record to create one.')],
        });
      }

      const activeInf = data.infractions.filter((i) => i.active);
      const promoText =
        data.promotions.slice(0, 5).map((p) => `• **${p.old_rank || 'N/A'} → ${p.new_rank}** (<t:${Math.floor(new Date(p.created_at).getTime() / 1000)}:d>)`).join('\n') ||
        'No promotions recorded';
      const infText =
        activeInf.slice(0, 5).map((i) => `• \`${i.infraction_id}\` **${i.infraction_type}**: ${i.reason}`).join('\n') ||
        'No active infractions';
      const recText =
        data.records.slice(0, 5).map((r) => `• [${r.record_type.toUpperCase()}] ${r.content}`).join('\n') ||
        'No notes or activity records';

      return interaction.editReply({
        embeds: [
          infoEmbed(`Staff Profile • ${target.tag}`, null, [
            { name: 'Current Rank', value: data.profile.rank, inline: true },
            { name: 'Joined Staff', value: `<t:${Math.floor(new Date(data.profile.joined_staff_at).getTime() / 1000)}:D>`, inline: true },
            { name: 'Active Infractions', value: String(activeInf.length), inline: true },
            { name: 'Recent Promotions', value: promoText, inline: false },
            { name: 'Active Infractions List', value: infText, inline: false },
            { name: 'Notes & Activity Records', value: recText, inline: false },
          ]),
        ],
      });
    }

    if (sub === 'record') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can add staff records.')], ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const target = interaction.options.getUser('member', true);
      const type = interaction.options.getString('type', true);
      const content = interaction.options.getString('content', true);

      await addStaffRecord({
        guildId: interaction.guildId,
        targetUser: target,
        recordType: type,
        content,
        actorId: interaction.user.id,
        actorTag: interaction.user.tag,
      });

      return interaction.editReply({
        embeds: [successEmbed('Staff Record Saved', `Added **${type}** record to <@${target.id}>.`)],
      });
    }

    if (sub === 'promote') {
      if (!hasManagementRole(interaction.member, serverConfig)) {
        return interaction.reply({ embeds: [errorEmbed('Permission Denied', 'Only management can promote staff.')], ephemeral: true });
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

      return interaction.editReply({
        embeds: [
          successEmbed('Staff Promoted', `<@${target.id}> has been promoted from **${result.oldRank}** to **${result.newRank}**.`),
        ],
      });
    }
  },
};
