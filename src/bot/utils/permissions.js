const { PermissionsBitField } = require('discord.js');
const { getCommandConfig } = require('../../services/configService');

function hasManagementRole(member, serverConfig) {
  if (!member) return false;
  if (
    member.permissions.has(PermissionsBitField.Flags.Administrator) ||
    member.permissions.has(PermissionsBitField.Flags.ManageGuild)
  ) {
    return true;
  }

  let mgmtRole = null;
  if (serverConfig?.management_role_id) {
    mgmtRole = member.guild.roles.cache.get(serverConfig.management_role_id) || null;
  }
  if (!mgmtRole && serverConfig?.management_role_name) {
    mgmtRole = member.guild.roles.cache.find((r) => r.name === serverConfig.management_role_name) || null;
  }

  if (mgmtRole) {
    // Management Team role OR any role positioned higher in Discord hierarchy
    if (member.roles.cache.has(mgmtRole.id)) return true;
    if (member.roles.highest && member.roles.highest.position >= mgmtRole.position) return true;
  }

  return false;
}

function hasStaffRole(member, serverConfig) {
  if (!member) return false;
  if (hasManagementRole(member, serverConfig)) return true;

  const staffIds = new Set(Array.isArray(serverConfig?.staff_role_ids) ? serverConfig.staff_role_ids : []);
  if (serverConfig?.ticket_support_role_id) staffIds.add(serverConfig.ticket_support_role_id);
  if (serverConfig?.online_staff_role_id) staffIds.add(serverConfig.online_staff_role_id);
  if (serverConfig?.moderator_role_id) staffIds.add(serverConfig.moderator_role_id);
  if (serverConfig?.administrator_role_id) staffIds.add(serverConfig.administrator_role_id);

  return member.roles.cache.some((role) => staffIds.has(role.id));
}

async function checkCommandAccess(interaction, commandName, serverConfig) {
  const cmdCfg = await getCommandConfig(interaction.guildId, commandName);

  if (cmdCfg && cmdCfg.enabled === false) {
    return {
      allowed: false,
      reason: `The \`/${commandName}\` command is currently disabled by server administration.`,
    };
  }

  const allowedRoleIds = Array.isArray(cmdCfg?.allowed_role_ids) ? cmdCfg.allowed_role_ids : [];
  if (allowedRoleIds.length > 0 && interaction.member) {
    const isAdmin = interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
    const hasAllowedRole = interaction.member.roles.cache.some((r) => allowedRoleIds.includes(r.id));
    if (!isAdmin && !hasAllowedRole) {
      return {
        allowed: false,
        reason: 'You do not have one of the configured roles required to use this command.',
      };
    }
  }

  return { allowed: true };
}

function parseDurationToSeconds(input) {
  const str = String(input || '').trim().toLowerCase();
  const match = str.match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/);
  if (!match) return null;

  const amount = Number(match[1]);
  const unit = match[2][0];
  const multipliers = { s: 1, m: 60, h: 3600, d: 86400 };
  const totalSeconds = amount * multipliers[unit];

  // Discord timeout limit: minimum 1 second, maximum 28 days (2419200 seconds)
  if (!Number.isFinite(totalSeconds) || totalSeconds < 1 || totalSeconds > 2419200) {
    return null;
  }
  return totalSeconds;
}

module.exports = {
  hasManagementRole,
  hasStaffRole,
  checkCommandAccess,
  parseDurationToSeconds,
};
