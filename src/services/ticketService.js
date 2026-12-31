const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
  AttachmentBuilder,
} = require('discord.js');
const { query } = require('../db/pool');
const { getServerConfig } = require('./configService');
const { logAudit, sendChannelLog, buildSimpleLogEmbed } = require('./auditService');
const { brandEmbed } = require('../bot/utils/embeds');

const TICKET_CATEGORIES = [
  { id: 'General Support', label: 'General Support', emoji: '🎫', style: ButtonStyle.Primary },
  { id: 'Staff Report', label: 'Staff Report', emoji: '🛡️', style: ButtonStyle.Danger },
  { id: 'Ban Appeal', label: 'Ban Appeal', emoji: '⚖️', style: ButtonStyle.Secondary },
  { id: 'Management Inquiry', label: 'Management Inquiry', emoji: '📋', style: ButtonStyle.Success },
];

function buildTicketPanel(serverConfig) {
  const embed = brandEmbed({
    title: serverConfig.ticket_panel_title || 'Toronto Roleplay Support',
    description:
      serverConfig.ticket_panel_description ||
      'Select a category below to open a private ticket with our staff team.',
    color: serverConfig.embed_color || '#1E3A8A',
    fields: [
      {
        name: 'Available Categories',
        value: TICKET_CATEGORIES.map((c) => `${c.emoji} **${c.label}**`).join('\n'),
      },
    ],
  });

  const row = new ActionRowBuilder().addComponents(
    TICKET_CATEGORIES.map((cat) =>
      new ButtonBuilder()
        .setCustomId(`ticket:open:${cat.id}`)
        .setLabel(cat.label)
        .setEmoji(cat.emoji)
        .setStyle(cat.style)
    )
  );

  return { embeds: [embed], components: [row] };
}

function buildTicketControlsRow(claimed = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ticket:claim')
      .setLabel(claimed ? 'Claimed' : 'Claim Ticket')
      .setEmoji('🙋')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(claimed),
    new ButtonBuilder()
      .setCustomId('ticket:close')
      .setLabel('Close Ticket')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger)
  );
}

async function generateTicketCode(guildId) {
  const res = await query('SELECT COUNT(*)::int AS count FROM tickets WHERE guild_id = $1', [guildId]);
  const num = (res.rows[0]?.count || 0) + 1;
  return `TKT-${String(num).padStart(4, '0')}`;
}

async function openTicket({ client, guild, user, category = 'General Support', reason = 'No reason provided' }) {
  const cfg = await getServerConfig(guild.id);

  if (cfg.ticket_prevent_duplicate) {
    const existing = await query(
      `SELECT * FROM tickets WHERE guild_id = $1 AND opener_id = $2 AND status = 'open' LIMIT 1`,
      [guild.id, user.id]
    );
    if (existing.rows.length > 0) {
      throw new Error(`You already have an open ticket: <#${existing.rows[0].channel_id}> (${existing.rows[0].ticket_code}).`);
    }
  }

  const ticketCode = await generateTicketCode(guild.id);
  const safeName = `${ticketCode.toLowerCase()}-${user.username.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'user'}`;

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    {
      id: user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    },
    {
      id: client.user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.ManageMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    },
  ];

  if (cfg.ticket_support_role_id) {
    overwrites.push({
      id: cfg.ticket_support_role_id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.AttachFiles,
      ],
    });
  }
  if (cfg.management_role_id) {
    overwrites.push({
      id: cfg.management_role_id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.ManageMessages,
      ],
    });
  }

  const channelOptions = {
    name: safeName,
    type: ChannelType.GuildText,
    topic: `Ticket ${ticketCode} | Opener: ${user.tag} (${user.id}) | Category: ${category}`,
    permissionOverwrites: overwrites,
  };
  if (cfg.ticket_category_id) {
    channelOptions.parent = cfg.ticket_category_id;
  }

  const channel = await guild.channels.create(channelOptions);

  const insertRes = await query(
    `INSERT INTO tickets (ticket_code, guild_id, channel_id, opener_id, opener_tag, category, reason, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'open')
     RETURNING *`,
    [ticketCode, guild.id, channel.id, user.id, user.tag, category, reason]
  );
  const ticket = insertRes.rows[0];

  const welcomeEmbed = brandEmbed({
    title: `${ticketCode} • ${category}`,
    description: `Welcome <@${user.id}>! A member of our staff team will assist you shortly.`,
    color: cfg.embed_color || '#1E3A8A',
    fields: [
      { name: 'Opened By', value: `<@${user.id}> (\`${user.id}\`)`, inline: true },
      { name: 'Category', value: category, inline: true },
      { name: 'Reason', value: reason || 'Opened via panel', inline: false },
    ],
  });

  const mention = cfg.ticket_support_role_id ? `<@${user.id}> <@&${cfg.ticket_support_role_id}>` : `<@${user.id}>`;
  await channel.send({
    content: mention,
    embeds: [welcomeEmbed],
    components: [buildTicketControlsRow(false)],
  });

  await logAudit({
    guildId: guild.id,
    actorId: user.id,
    actorTag: user.tag,
    source: 'discord',
    action: 'TICKET_OPEN',
    targetId: ticketCode,
    details: { channelId: channel.id, category },
  });

  await sendChannelLog(
    client,
    guild.id,
    'ticket_log_channel_id',
    buildSimpleLogEmbed({
      title: `Ticket Opened • ${ticketCode}`,
      description: `<@${user.id}> opened <#${channel.id}>`,
      color: '#16A34A',
      fields: [{ name: 'Category', value: category, inline: true }],
    })
  );

  return { ticket, channel };
}

async function claimTicket({ guildId, channel, user }) {
  const res = await query(`SELECT * FROM tickets WHERE channel_id = $1 AND status = 'open'`, [channel.id]);
  if (res.rows.length === 0) {
    throw new Error('This channel is not an active open ticket.');
  }

  const ticket = res.rows[0];
  if (ticket.claimed_by) {
    throw new Error(`This ticket is already claimed by <@${ticket.claimed_by}>.`);
  }

  await query(`UPDATE tickets SET claimed_by = $1, claimed_by_tag = $2 WHERE id = $3`, [
    user.id,
    user.tag,
    ticket.id,
  ]);

  await logAudit({
    guildId,
    actorId: user.id,
    actorTag: user.tag,
    source: 'discord',
    action: 'TICKET_CLAIM',
    targetId: ticket.ticket_code,
  });

  return ticket;
}

async function fetchAllChannelMessages(channel) {
  const collected = [];
  let lastId = null;
  while (collected.length < 500) {
    const options = { limit: 100 };
    if (lastId) options.before = lastId;
    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;
    for (const msg of batch.values()) collected.push(msg);
    lastId = batch.last().id;
    if (batch.size < 100) break;
  }
  return collected.reverse();
}

async function closeTicket({ client, guildId, channelId, closedById, closedByTag, reason = 'Ticket resolved', source = 'discord' }) {
  const res = await query(`SELECT * FROM tickets WHERE channel_id = $1 AND status = 'open'`, [channelId]);
  if (res.rows.length === 0) {
    throw new Error('No open ticket found for this channel.');
  }
  const ticket = res.rows[0];

  const channel = await client.channels.fetch(channelId).catch(() => null);
  let messages = [];
  if (channel && channel.isTextBased()) {
    messages = await fetchAllChannelMessages(channel).catch(() => []);
  }

  const transcriptEntries = messages.map((m) => ({
    id: m.id,
    authorId: m.author.id,
    authorTag: m.author.tag,
    content: m.content || (m.embeds.length > 0 ? `[Embed: ${m.embeds[0].title || 'Embed'}]` : '[Attachment/Empty]'),
    attachments: m.attachments.map((a) => a.url),
    createdAt: m.createdAt.toISOString(),
  }));

  const transcriptLines = [
    `TORONTO ROLEPLAY - TICKET TRANSCRIPT`,
    `Ticket Code: ${ticket.ticket_code}`,
    `Category: ${ticket.category}`,
    `Opener: ${ticket.opener_tag} (${ticket.opener_id})`,
    `Claimed By: ${ticket.claimed_by_tag || 'Unclaimed'}`,
    `Closed By: ${closedByTag} (${closedById})`,
    `Close Reason: ${reason}`,
    `Opened At: ${new Date(ticket.created_at).toISOString()}`,
    `Closed At: ${new Date().toISOString()}`,
    `==================================================`,
    ...transcriptEntries.map((e) => {
      const att = e.attachments.length ? ` [Attachments: ${e.attachments.join(', ')}]` : '';
      return `[${e.createdAt}] ${e.authorTag}: ${e.content}${att}`;
    }),
  ];
  const transcriptText = transcriptLines.join('\n');

  await query(
    `UPDATE tickets
     SET status = 'closed', closed_by = $1, closed_reason = $2, closed_at = NOW()
     WHERE id = $3`,
    [closedById, reason, ticket.id]
  );

  await query(
    `INSERT INTO ticket_transcripts (ticket_id, ticket_code, guild_id, message_count, transcript_text, transcript_json)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [ticket.id, ticket.ticket_code, guildId, transcriptEntries.length, transcriptText, JSON.stringify(transcriptEntries)]
  );

  const cfg = await getServerConfig(guildId);
  const logChannelId = cfg.ticket_log_channel_id || cfg.staff_logs_channel_id;
  if (logChannelId && client.isReady()) {
    const logCh = await client.channels.fetch(logChannelId).catch(() => null);
    if (logCh && logCh.isTextBased()) {
      const attachment = new AttachmentBuilder(Buffer.from(transcriptText, 'utf8'), {
        name: `${ticket.ticket_code}-transcript.txt`,
      });
      await logCh
        .send({
          embeds: [
            buildSimpleLogEmbed({
              title: `Ticket Closed • ${ticket.ticket_code}`,
              color: '#DC2626',
              fields: [
                { name: 'Opener', value: `<@${ticket.opener_id}>`, inline: true },
                { name: 'Closed By', value: `<@${closedById}>`, inline: true },
                { name: 'Category', value: ticket.category, inline: true },
                { name: 'Messages', value: String(transcriptEntries.length), inline: true },
                { name: 'Reason', value: reason, inline: false },
              ],
            }),
          ],
          files: [attachment],
        })
        .catch(() => null);
    }
  }

  // Attempt to DM transcript summary to opener
  if (client.isReady()) {
    const openerUser = await client.users.fetch(ticket.opener_id).catch(() => null);
    if (openerUser) {
      const attachment = new AttachmentBuilder(Buffer.from(transcriptText, 'utf8'), {
        name: `${ticket.ticket_code}-transcript.txt`,
      });
      await openerUser
        .send({
          embeds: [
            brandEmbed({
              title: `Ticket Closed • ${ticket.ticket_code}`,
              description: `Your ticket in **Toronto Roleplay** has been closed.`,
              color: '#475569',
              fields: [{ name: 'Close Reason', value: reason }],
            }),
          ],
          files: [attachment],
        })
        .catch(() => null);
    }
  }

  await logAudit({
    guildId,
    actorId: closedById,
    actorTag: closedByTag,
    source,
    action: 'TICKET_CLOSE',
    targetId: ticket.ticket_code,
    details: { reason, messageCount: transcriptEntries.length },
  });

  if (channel) {
    setTimeout(() => {
      channel.delete(`Ticket ${ticket.ticket_code} closed by ${closedByTag}`).catch(() => null);
    }, 5000);
  }

  return ticket;
}

async function addMemberToTicket(channel, userId) {
  const res = await query(`SELECT * FROM tickets WHERE channel_id = $1 AND status = 'open'`, [channel.id]);
  if (res.rows.length === 0) throw new Error('This command can only be used inside an open ticket channel.');
  await channel.permissionOverwrites.edit(userId, {
    ViewChannel: true,
    SendMessages: true,
    ReadMessageHistory: true,
    AttachFiles: true,
  });
  return res.rows[0];
}

async function removeMemberFromTicket(channel, userId) {
  const res = await query(`SELECT * FROM tickets WHERE channel_id = $1 AND status = 'open'`, [channel.id]);
  if (res.rows.length === 0) throw new Error('This command can only be used inside an open ticket channel.');
  if (res.rows[0].opener_id === userId) throw new Error('You cannot remove the ticket opener.');
  await channel.permissionOverwrites.delete(userId);
  return res.rows[0];
}

module.exports = {
  TICKET_CATEGORIES,
  buildTicketPanel,
  buildTicketControlsRow,
  openTicket,
  claimTicket,
  closeTicket,
  addMemberToTicket,
  removeMemberFromTicket,
};
