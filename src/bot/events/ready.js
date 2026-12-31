const config = require('../../config/env');
const { getServerConfig, updateServerConfig } = require('../../services/configService');
const { restoreActiveSessionUpdaters } = require('../../services/sessionService');

module.exports = {
  name: 'ready',
  once: true,
  async execute(readyClient, client) {
    console.log(`[Discord] Logged in as ${readyClient.user.tag}`);

    try {
      const guild = await client.guilds.fetch(config.discord.guildId).catch(() => null);
      if (guild) {
        await guild.roles.fetch().catch(() => null);
        const cfg = await getServerConfig(guild.id);
        if (!cfg.management_role_id) {
          const mgmtRole = guild.roles.cache.find((r) => r.name === (cfg.management_role_name || '𝐌𝐚𝐧𝐚𝐠𝐞𝐦𝐞𝐧𝐭 𝐓𝐞𝐚𝐦'));
          if (mgmtRole) {
            await updateServerConfig(guild.id, { management_role_id: mgmtRole.id });
            console.log(`[Discord] Auto-linked Management Team role (${mgmtRole.id}).`);
          }
        }
      }

      await restoreActiveSessionUpdaters(client);
    } catch (err) {
      console.error('[Ready] Post-login initialization error:', err.message);
    }
  },
};
