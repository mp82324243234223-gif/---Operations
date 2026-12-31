const config = require('../../config/env');
const { getServerConfig } = require('../../services/configService');
const { hasManagementRole, hasStaffRole } = require('../../bot/utils/permissions');

async function resolveMemberPermissions(client, userId) {
  const guildId = config.discord.guildId;
  const serverConfig = await getServerConfig(guildId);

  if (!client || !client.isReady()) {
    return { inGuild: false, isStaff: false, isManagement: false };
  }

  const guild = await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    return { inGuild: false, isStaff: false, isManagement: false };
  }

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    return { inGuild: false, isStaff: false, isManagement: false };
  }

  return {
    inGuild: true,
    isStaff: hasStaffRole(member, serverConfig),
    isManagement: hasManagementRole(member, serverConfig),
    member,
  };
}

function attachAuthMiddlewares(client) {
  async function requireAuth(req, res, next) {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'Authentication required. Please log in with Discord.' });
    }

    const perms = await resolveMemberPermissions(client, req.session.user.id);
    if (!perms.inGuild || !perms.isStaff) {
      return res.status(403).json({
        error: 'Access denied. You must be a Toronto Roleplay staff or management member.',
      });
    }

    req.authPerms = perms;
    next();
  }

  async function requireManagement(req, res, next) {
    if (!req.session || !req.session.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const perms = req.authPerms || (await resolveMemberPermissions(client, req.session.user.id));
    if (!perms.inGuild || !perms.isManagement) {
      return res.status(403).json({
        error: 'Management access required for this action.',
      });
    }

    req.authPerms = perms;
    next();
  }

  return { requireAuth, requireManagement, resolveMemberPermissions };
}

module.exports = { attachAuthMiddlewares, resolveMemberPermissions };
