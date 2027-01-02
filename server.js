const config = require('./src/config/env');
const { initDatabase } = require('./src/db/schema');
const { ensureCommandConfigs } = require('./src/services/configService');
const { createDiscordClient } = require('./src/bot/client');
const { deployCommands } = require('./src/bot/deployCommands');
const { createWebApp } = require('./src/web/app');

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught Exception:', err);
});

async function bootstrap() {
  console.log('==============================================');
  console.log('   OPERATIONS • Toronto Roleplay System');
  console.log('==============================================');

  // 1. Initialize PostgreSQL tables & defaults
  await initDatabase();
  await ensureCommandConfigs(config.discord.guildId);

  // 2. Create Discord client
  const client = createDiscordClient();

  // 3. Set bot activity when Discord is ready
  client.once('ready', () => {
    client.user.setActivity('🍁 Toronto Roleplay', {
      type: 3 // Watching
    });

    console.log('[Bot] Watching 🍁 Toronto Roleplay');
  });

  // 4. Optionally auto-deploy slash commands to guild
  if (config.discord.autoDeployCommands) {
    try {
      await deployCommands();
    } catch (err) {
      console.error(
        '[Commands] Auto-deploy failed (you can run `npm run deploy-commands` manually):',
        err.message
      );
    }
  }

  // 5. Start Express Web Dashboard immediately
  const app = createWebApp(client);
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[Web] OPERATIONS dashboard listening on port ${config.port} (${config.dashboardUrl})`
    );
  });

  // 6. Log into Discord Gateway
  await client.login(config.discord.token);

  // Graceful shutdown
  const shutdown = async (signal) => {
    console.log(`[System] Received ${signal}, shutting down cleanly...`);
    server.close();

    try {
      await client.destroy();
    } catch (_) {}

    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[Fatal] Failed to start OPERATIONS:', err);
  process.exit(1);
});
