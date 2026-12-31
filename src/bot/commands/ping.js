const { SlashCommandBuilder } = require('discord.js');
const { pool } = require('../../db/pool');
const { infoEmbed } = require('../utils/embeds');

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return `${d}d ${h}h ${m}m ${s}s`;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check OPERATIONS bot latency, Discord API latency, and uptime'),

  async execute(interaction, client) {
    const sent = await interaction.deferReply({ fetchReply: true });
    const botLatency = sent.createdTimestamp - interaction.createdTimestamp;
    const apiLatency = Math.round(client.ws.ping);

    let dbStatus = 'Connected';
    try {
      await pool.query('SELECT 1');
    } catch {
      dbStatus = 'Error';
    }

    await interaction.editReply({
      embeds: [
        infoEmbed('OPERATIONS • System Status', null, [
          { name: 'Bot Latency', value: `\`${botLatency}ms\``, inline: true },
          { name: 'Discord API Latency', value: `\`${apiLatency}ms\``, inline: true },
          { name: 'Bot Uptime', value: `\`${formatUptime(process.uptime())}\``, inline: true },
          { name: 'PostgreSQL', value: dbStatus, inline: true },
        ]),
      ],
    });
  },
};
