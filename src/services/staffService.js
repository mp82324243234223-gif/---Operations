const { query } = require('../db/pool');
const { logAudit, sendChannelLog } = require('./auditService');
const { brandEmbed } = require('../bot/utils/embeds');

async function ensureStaffProfile(guildId, userId, userTag = null) {
  await query(
    `INSERT INTO staff_profiles (guild_id, user_id, user_tag)
     VALUES ($1, $2, $3)
     ON CONFLICT (guild_id, user_id)
     DO UPDATE SET user_tag = COALESCE($3, staff_profiles.user_tag), updated_at = NOW()`,
    [guildId, userId, userTag]
  );
  const res = await query('SELECT * FROM staff_profiles WHERE guild_id = $1 AND user_id = $2', [guildId, userId]);
  return res.rows[0];
}

async function getStaffProfileDetails(guildId, userId) {
  const [profileRes, promoRes, infRes, recRes] = await Promise.all([
    query('SELECT * FROM staff_profiles WHERE guild_id = $1 AND user_id = $2', [guildId, userId]),
    query('SELECT * FROM promotions WHERE guild_id = $1 AND user_id = $2 ORDER BY created_at DESC', [guildId, userId]),
    query('SELECT * FROM infractions WHERE guild_id = $1 AND user_id = $2 ORDER BY created_at DESC', [guildId, userId]),
    query('SELECT * FROM staff_records WHERE guild_id = $1 AND user_id = $2 ORDER BY created_at DESC', [guildId, userId]),
  ]);

  return {
    profile: profileRes.rows[0] || null,
    promotions: promoRes.rows,
    infractions: infRes.rows,
    records: recRes.rows,
  };
}

async function promoteStaff({
  client,
  guildId,
  targetUser,
  newRank,
  reason,
  roleId = null,
  promoterId,
  promoterTag,
  source = 'discord',
}) {
  const existing = await ensureStaffProfile(guildId, targetUser.id, targetUser.tag || targetUser.username);
  const oldRank = existing.rank;

  await query(
    `UPDATE staff_profiles SET rank = $1, user_tag = $2, updated_at = NOW() WHERE guild_id = $3 AND user_id = $4`,
    [newRank, targetUser.tag || targetUser.username, guildId, targetUser.id]
  );

  const promoRes = await query(
    `INSERT INTO promotions (guild_id, user_id, user_tag, old_rank, new_rank, role_id, reason, promoted_by, promoted_by_tag)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      guildId,
      targetUser.id,
      targetUser.tag || targetUser.username,
      oldRank,
      newRank,
      roleId,
      reason,
      promoterId,
      promoterTag,
    ]
  );

  let roleAssigned = false;
  if (roleId && client.isReady()) {
    const guild = await client.guilds.fetch(guildId).catch(() => null);
    const member = guild ? await guild.members.fetch(targetUser.id).catch(() => null) : null;
    if (member) {
      await member.roles
        .add(roleId, `Promoted to ${newRank} by ${promoterTag}`)
        .then(() => {
          roleAssigned = true;
        })
        .catch(() => {});
    }
  }

  let dmSent = false;
  if (client.isReady()) {
    const discordUser = await client.users.fetch(targetUser.id).catch(() => null);
    if (discordUser) {
      await discordUser
        .send({
          embeds: [
            brandEmbed({
              title: 'Staff Promotion • Toronto Roleplay',
              description: `Congratulations! You have been promoted to **${newRank}**.`,
              color: '#16A34A',
              fields: [
                { name: 'Previous Rank', value: oldRank, inline: true },
                { name: 'New Rank', value: newRank, inline: true },
                { name: 'Reason', value: reason, inline: false },
                { name: 'Promoted By', value: promoterTag, inline: true },
              ],
            }),
          ],
        })
        .then(() => {
          dmSent = true;
        })
        .catch(() => {});
    }
  }

  const announceEmbed = brandEmbed({
    title: '🎉 Staff Promotion Announcement',
    description: `Please join us in congratulating <@${targetUser.id}> on their promotion!`,
    color: '#16A34A',
    fields: [
      { name: 'Staff Member', value: `<@${targetUser.id}>`, inline: true },
      { name: 'Previous Rank', value: oldRank, inline: true },
      { name: 'New Rank', value: newRank, inline: true },
      { name: 'Reason', value: reason, inline: false },
      { name: 'Authorized By', value: `<@${promoterId}>`, inline: true },
    ],
  });

  await sendChannelLog(client, guildId, 'staff_movements_channel_id', announceEmbed);

  await logAudit({
    guildId,
    actorId: promoterId,
    actorTag: promoterTag,
    source,
    action: 'STAFF_PROMOTE',
    targetId: targetUser.id,
    details: { oldRank, newRank, roleId, roleAssigned, reason },
  });

  return {
    promotion: promoRes.rows[0],
    oldRank,
    newRank,
    roleAssigned,
    dmSent,
  };
}

async function addStaffRecord({ guildId, targetUser, recordType, content, actorId, actorTag, source = 'discord' }) {
  await ensureStaffProfile(guildId, targetUser.id, targetUser.tag || targetUser.username);
  const res = await query(
    `INSERT INTO staff_records (guild_id, user_id, record_type, content, created_by, created_by_tag)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [guildId, targetUser.id, recordType, content, actorId, actorTag]
  );

  await logAudit({
    guildId,
    actorId,
    actorTag,
    source,
    action: recordType === 'activity' ? 'STAFF_ACTIVITY_RECORDED' : 'STAFF_NOTE_ADDED',
    targetId: targetUser.id,
    details: { content },
  });

  return res.rows[0];
}

module.exports = {
  ensureStaffProfile,
  getStaffProfileDetails,
  promoteStaff,
  addStaffRecord,
};
