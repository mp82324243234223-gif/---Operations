const { EmbedBuilder } = require('discord.js');

function parseColor(hexColor, fallback = '#1E3A8A') {
  if (!hexColor || typeof hexColor !== 'string') return fallback;
  return /^#[0-9A-Fa-f]{6}$/.test(hexColor.trim()) ? hexColor.trim() : fallback;
}

function brandEmbed({ title, description, color = '#1E3A8A', fields = [], footer = 'Toronto Roleplay • OPERATIONS', thumbnail = null }) {
  const embed = new EmbedBuilder()
    .setColor(parseColor(color))
    .setTimestamp()
    .setFooter({ text: footer });

  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  if (Array.isArray(fields) && fields.length > 0) embed.addFields(fields);
  if (thumbnail) embed.setThumbnail(thumbnail);
  return embed;
}

function successEmbed(title, description, fields = []) {
  return brandEmbed({ title: `✅ ${title}`, description, color: '#16A34A', fields });
}

function errorEmbed(title, description, fields = []) {
  return brandEmbed({ title: `❌ ${title}`, description, color: '#DC2626', fields });
}

function warnEmbed(title, description, fields = []) {
  return brandEmbed({ title: `⚠️ ${title}`, description, color: '#D97706', fields });
}

function infoEmbed(title, description, fields = [], color = '#1E3A8A') {
  return brandEmbed({ title, description, color, fields });
}

module.exports = {
  brandEmbed,
  successEmbed,
  errorEmbed,
  warnEmbed,
  infoEmbed,
};
