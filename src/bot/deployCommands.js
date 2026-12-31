const fs = require('fs');
const path = require('path');
const { REST, Routes } = require('discord.js');
const config = require('../config/env');

async function deployCommands() {
  const commands = [];
  const commandsPath = path.join(__dirname, 'commands');
  const commandFiles = fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'));

  for (const file of commandFiles) {
    const cmd = require(path.join(commandsPath, file));
    if (cmd?.data) {
      commands.push(cmd.data.toJSON());
    }
  }

  const rest = new REST({ version: '10' }).setToken(config.discord.token);
  console.log(`[Commands] Deploying ${commands.length} slash commands to guild ${config.discord.guildId}...`);
  await rest.put(Routes.applicationGuildCommands(config.discord.clientId, config.discord.guildId), {
    body: commands,
  });
  console.log('[Commands] Slash commands deployed successfully.');
}

if (require.main === module) {
  deployCommands()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[Commands] Deployment failed:', err);
      process.exit(1);
    });
}

module.exports = { deployCommands };
