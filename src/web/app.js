const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const cors = require('cors');
const config = require('../config/env');
const { pool } = require('../db/pool');
const { attachAuthMiddlewares, resolveMemberPermissions } = require('./middleware/auth');
const { createApiRouter } = require('./routes/api');

function createWebApp(client) {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(cors({ origin: config.dashboardUrl, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  app.use(
    session({
      store: new PgSession({
        pool,
        tableName: 'web_sessions',
      }),
      name: 'operations.sid',
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.dashboardUrl.startsWith('https://') && config.nodeEnv === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000,
      },
    })
  );

  // Health endpoint for FadeHost / monitoring
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', botReady: client.isReady(), uptime: Math.floor(process.uptime()) });
  });

  // Discord OAuth2 Login
  app.get('/auth/discord', (req, res) => {
    const state = crypto.randomBytes(16).toString('hex');
    req.session.oauthState = state;
    const params = new URLSearchParams({
      client_id: config.discord.clientId,
      redirect_uri: config.discord.redirectUri,
      response_type: 'code',
      scope: 'identify guilds',
      state,
    });
    res.redirect(`https://discord.com/api/oauth2/authorize?${params.toString()}`);
  });

  // Discord OAuth2 Callback
  app.get('/auth/discord/callback', async (req, res) => {
    try {
      const { code, state } = req.query;
      if (!code || !state || state !== req.session.oauthState) {
        return res.redirect('/?auth_error=invalid_state');
      }
      delete req.session.oauthState;

      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: config.discord.clientId,
          client_secret: config.discord.clientSecret,
          grant_type: 'authorization_code',
          code: String(code),
          redirect_uri: config.discord.redirectUri,
        }),
      });

      if (!tokenRes.ok) {
        return res.redirect('/?auth_error=token_exchange_failed');
      }
      const tokenData = await tokenRes.json();

      const userRes = await fetch('https://discord.com/api/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!userRes.ok) {
        return res.redirect('/?auth_error=user_fetch_failed');
      }
      const discordUser = await userRes.json();

      const perms = await resolveMemberPermissions(client, discordUser.id);
      if (!perms.inGuild || !perms.isStaff) {
        return res.redirect('/?auth_error=unauthorized_role');
      }

      req.session.user = {
        id: discordUser.id,
        username: discordUser.username,
        tag:
          discordUser.discriminator && discordUser.discriminator !== '0'
            ? `${discordUser.username}#${discordUser.discriminator}`
            : discordUser.username,
        avatar: discordUser.avatar
          ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
          : 'https://cdn.discordapp.com/embed/avatars/0.png',
      };

      req.session.save(() => res.redirect('/'));
    } catch (err) {
      console.error('[OAuth2] Callback error:', err.message);
      res.redirect('/?auth_error=oauth_error');
    }
  });

  app.get('/auth/me', async (req, res) => {
    if (!req.session || !req.session.user) {
      return res.json({ authenticated: false });
    }
    const perms = await resolveMemberPermissions(client, req.session.user.id);
    if (!perms.inGuild || !perms.isStaff) {
      req.session.destroy(() => {});
      return res.json({ authenticated: false, reason: 'No longer authorized' });
    }
    return res.json({
      authenticated: true,
      user: req.session.user,
      permissions: {
        isStaff: perms.isStaff,
        isManagement: perms.isManagement,
      },
    });
  });

  app.post('/auth/logout', (req, res) => {
    req.session.destroy(() => {
      res.clearCookie('operations.sid');
      res.json({ ok: true });
    });
  });

  // Protected API routes
  const auth = attachAuthMiddlewares(client);
  app.use('/api', createApiRouter(client, auth));

  // Static Dashboard Frontend (disable stale browser caching on JS/CSS)
  const publicDir = path.join(__dirname, 'public');
  app.use(
    express.static(publicDir, {
      setHeaders: (res) => {
        res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.get('*', (req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  return app;
}

module.exports = { createWebApp };
