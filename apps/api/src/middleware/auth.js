'use strict';

const { SignJWT, jwtVerify, createRemoteJWKSet } = require('jose');
const { config } = require('../config');
const { metrics } = require('../metrics');

let remoteJwks = null;

function getLocalSecretKey() {
  return new TextEncoder().encode(config.localDemoJwtSecret);
}

function getSupabaseSecretKey() {
  if (!config.supabaseJwtSecret) return null;
  return new TextEncoder().encode(config.supabaseJwtSecret);
}

async function issueLocalDemoToken(profile) {
  const secret = getLocalSecretKey();
  return new SignJWT({
    email: profile.email,
    app_metadata: { role: profile.role },
    user_metadata: { display_name: profile.display_name },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(profile.id)
    .setIssuedAt()
    .setIssuer('edxso-local-demo')
    .setAudience('authenticated')
    .setExpirationTime('8h')
    .sign(secret);
}

async function verifyBearerToken(token) {
  // 1. If AUTH_MODE === 'local_demo', verify local HS256 demo token
  if (config.authMode === 'local_demo') {
    const { payload } = await jwtVerify(token, getLocalSecretKey(), {
      issuer: 'edxso-local-demo',
      audience: 'authenticated',
    });
    return payload;
  }

  // 2. Supabase JWT verification (HS256 secret if provided, otherwise JWKS or Auth user endpoint)
  const sbSecret = getSupabaseSecretKey();
  if (sbSecret) {
    const { payload } = await jwtVerify(token, sbSecret);
    return payload;
  }

  if (config.supabaseUrl && !config.supabaseUrl.includes('YOUR_PROJECT_REF')) {
    try {
      if (!remoteJwks) {
        remoteJwks = createRemoteJWKSet(
          new URL(`${config.supabaseUrl}/auth/v1/.well-known/jwks.json`)
        );
      }
      const { payload } = await jwtVerify(token, remoteJwks);
      return payload;
    } catch {
      // Fallback to Supabase /auth/v1/user verification
      const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
        headers: {
          apikey: config.supabaseAnonKey || config.supabaseServiceRoleKey,
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        throw new Error('supabase_token_rejected');
      }
      const user = await res.json();
      return {
        sub: user.id,
        email: user.email,
        app_metadata: user.app_metadata || {},
        user_metadata: user.user_metadata || {},
      };
    }
  }

  throw new Error('auth_provider_not_configured');
}

function createAuthMiddleware(store) {
  async function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      metrics.authFailuresTotal.inc({ reason: 'missing_bearer_token' });
      return res.status(401).json({
        error: 'unauthorized',
        message: 'Missing or malformed Authorization Bearer header.',
        requestId: req.requestId,
      });
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      metrics.authFailuresTotal.inc({ reason: 'empty_bearer_token' });
      return res.status(401).json({
        error: 'unauthorized',
        message: 'Empty bearer token.',
        requestId: req.requestId,
      });
    }

    try {
      const payload = await verifyBearerToken(token);
      const userId = payload.sub;
      if (!userId) {
        metrics.authFailuresTotal.inc({ reason: 'missing_sub_claim' });
        return res.status(401).json({
          error: 'unauthorized',
          message: 'Token subject claim is missing.',
          requestId: req.requestId,
        });
      }

      // Resolve authoritative role from database profile first, falling back to
      // server-controlled app_metadata.role (NEVER user_metadata or request body).
      const profile = await store.getProfileById(userId);
      const appMetaRole =
        payload.app_metadata && payload.app_metadata.role === 'admin'
          ? 'admin'
          : 'user';
      const resolvedRole = profile ? profile.role : appMetaRole;

      req.user = {
        id: userId,
        email: (profile && profile.email) || payload.email || 'unknown@example.test',
        displayName:
          (profile && profile.display_name) ||
          (payload.user_metadata && payload.user_metadata.display_name) ||
          'Studio User',
        role: resolvedRole === 'admin' ? 'admin' : 'user',
      };

      return next();
    } catch (err) {
      metrics.authFailuresTotal.inc({ reason: 'invalid_or_expired_token' });
      req.log.warn({ err: err.message }, 'Authentication token verification failed');
      return res.status(401).json({
        error: 'unauthorized',
        message: 'Invalid or expired authentication token.',
        requestId: req.requestId,
      });
    }
  }

  function requireRole(allowedRoles) {
    const allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
    return (req, res, next) => {
      if (!req.user) {
        metrics.authFailuresTotal.inc({ reason: 'unauthenticated_rbac_check' });
        return res.status(401).json({
          error: 'unauthorized',
          message: 'Authentication required.',
          requestId: req.requestId,
        });
      }

      if (!allowed.includes(req.user.role)) {
        metrics.authFailuresTotal.inc({ reason: 'forbidden_role' });
        req.log.warn(
          { user_id: req.user.id, role: req.user.role, required: allowed },
          'RBAC policy denied request'
        );
        return res.status(403).json({
          error: 'forbidden',
          message: 'Insufficient permissions for this resource.',
          requestId: req.requestId,
        });
      }

      return next();
    };
  }

  return {
    requireAuth,
    requireRole,
  };
}

module.exports = {
  createAuthMiddleware,
  issueLocalDemoToken,
};
