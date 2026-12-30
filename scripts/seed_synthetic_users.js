#!/usr/bin/env node
/**
 * Seed fictional EDXSO studio users against a Supabase project.
 *
 * Identities (synthetic only):
 *   User A  user.a@example.test
 *   User B  user.b@example.test
 *   Admin   admin.studio@example.test
 *
 * Requires server-side secrets in the environment:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   SEED_USER_A_PASSWORD, SEED_USER_B_PASSWORD, SEED_ADMIN_PASSWORD
 *
 * This script never prints service-role keys. Passwords are read from env and
 * echoed only as a redacted confirmation.
 *
 * Usage (from repo root, after copying .env.example -> .env and filling values):
 *   node scripts/seed_synthetic_users.js
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv(path.join(ROOT, '.env'));

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const STARTING_CREDITS = Number.parseInt(process.env.SEED_STARTING_CREDITS || '100', 10);

const USERS = [
  {
    key: 'user_a',
    email: process.env.SEED_USER_A_EMAIL || 'user.a@example.test',
    password: process.env.SEED_USER_A_PASSWORD || '',
    displayName: 'Synthetic User A',
    role: 'user',
  },
  {
    key: 'user_b',
    email: process.env.SEED_USER_B_EMAIL || 'user.b@example.test',
    password: process.env.SEED_USER_B_PASSWORD || '',
    displayName: 'Synthetic User B',
    role: 'user',
  },
  {
    key: 'admin',
    email: process.env.SEED_ADMIN_EMAIL || 'admin.studio@example.test',
    password: process.env.SEED_ADMIN_PASSWORD || '',
    displayName: 'Synthetic Studio Admin',
    role: 'admin',
  },
];

function assertConfig() {
  const missing = [];
  if (!SUPABASE_URL || SUPABASE_URL.includes('YOUR_PROJECT_REF')) missing.push('SUPABASE_URL');
  if (!SERVICE_ROLE_KEY || SERVICE_ROLE_KEY.startsWith('REPLACE_WITH_')) {
    missing.push('SUPABASE_SERVICE_ROLE_KEY');
  }
  for (const user of USERS) {
    if (!user.password || user.password.startsWith('REPLACE_WITH_')) {
      missing.push(`password for ${user.email}`);
    }
    if (!user.email.endsWith('@example.test')) {
      throw new Error(`Refusing to seed non-synthetic email: ${user.email}`);
    }
  }
  if (!Number.isInteger(STARTING_CREDITS) || STARTING_CREDITS <= 0) {
    throw new Error('SEED_STARTING_CREDITS must be a positive integer');
  }
  if (missing.length) {
    throw new Error(`Missing or placeholder configuration: ${missing.join(', ')}`);
  }
}

function adminHeaders(extra) {
  return {
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function supabaseFetch(pathname, options = {}) {
  const response = await fetch(`${SUPABASE_URL}${pathname}`, options);
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }
  return { ok: response.ok, status: response.status, body };
}

async function findUserByEmail(email) {
  const encoded = encodeURIComponent(email);
  const result = await supabaseFetch(`/auth/v1/admin/users?email=${encoded}`, {
    method: 'GET',
    headers: adminHeaders(),
  });
  if (!result.ok) {
    throw new Error(`Lookup failed for ${email}: HTTP ${result.status} ${JSON.stringify(result.body)}`);
  }
  const users = Array.isArray(result.body?.users) ? result.body.users : [];
  return users.find((user) => (user.email || '').toLowerCase() === email.toLowerCase()) || null;
}

async function createOrUpdateUser(spec) {
  const existing = await findUserByEmail(spec.email);
  const payload = {
    email: spec.email,
    password: spec.password,
    email_confirm: true,
    app_metadata: { role: spec.role },
    user_metadata: { display_name: spec.displayName },
  };

  if (!existing) {
    const created = await supabaseFetch('/auth/v1/admin/users', {
      method: 'POST',
      headers: adminHeaders(),
      body: JSON.stringify(payload),
    });
    if (!created.ok) {
      throw new Error(`Create failed for ${spec.email}: HTTP ${created.status} ${JSON.stringify(created.body)}`);
    }
    return created.body;
  }

  const updated = await supabaseFetch(`/auth/v1/admin/users/${existing.id}`, {
    method: 'PUT',
    headers: adminHeaders(),
    body: JSON.stringify({
      password: spec.password,
      email_confirm: true,
      app_metadata: { role: spec.role },
      user_metadata: { display_name: spec.displayName },
    }),
  });
  if (!updated.ok) {
    throw new Error(`Update failed for ${spec.email}: HTTP ${updated.status} ${JSON.stringify(updated.body)}`);
  }
  return updated.body;
}

async function upsertProfile(userId, spec) {
  const result = await supabaseFetch('/rest/v1/profiles?on_conflict=id', {
    method: 'POST',
    headers: adminHeaders({
      Prefer: 'resolution=merge-duplicates,return=representation',
    }),
    body: JSON.stringify({
      id: userId,
      email: spec.email,
      display_name: spec.displayName,
      role: spec.role,
    }),
  });
  if (!result.ok) {
    throw new Error(`Profile upsert failed for ${spec.email}: HTTP ${result.status} ${JSON.stringify(result.body)}`);
  }
}

async function ensureCreditAccount(userId) {
  const existing = await readBalance(userId);
  if (existing) return;

  const result = await supabaseFetch('/rest/v1/credit_accounts', {
    method: 'POST',
    headers: adminHeaders({
      Prefer: 'return=representation',
    }),
    body: JSON.stringify({
      user_id: userId,
      available_balance: 0,
      reserved_balance: 0,
    }),
  });
  // 409: the auth trigger created the row between the read and the insert.
  if (!result.ok && result.status !== 409) {
    throw new Error(`Credit account ensure failed: HTTP ${result.status} ${JSON.stringify(result.body)}`);
  }
}

async function readBalance(userId) {
  const result = await supabaseFetch(
    `/rest/v1/credit_accounts?user_id=eq.${userId}&select=available_balance,reserved_balance`,
    { method: 'GET', headers: adminHeaders() }
  );
  if (!result.ok) {
    throw new Error(`Balance read failed: HTTP ${result.status} ${JSON.stringify(result.body)}`);
  }
  return Array.isArray(result.body) ? result.body[0] : null;
}

async function grantStartingCredits(userId, email) {
  const balance = await readBalance(userId);
  const available = balance ? Number(balance.available_balance) : 0;
  if (available >= STARTING_CREDITS) {
    return { granted: false, available };
  }
  const delta = STARTING_CREDITS - available;
  const result = await supabaseFetch('/rest/v1/rpc/grant_credits', {
    method: 'POST',
    headers: adminHeaders(),
    body: JSON.stringify({
      p_user_id: userId,
      p_amount: delta,
      p_reason: `synthetic seed grant for ${email}`,
      p_request_id: 'seed-synthetic-users',
    }),
  });
  if (!result.ok) {
    throw new Error(`grant_credits failed for ${email}: HTTP ${result.status} ${JSON.stringify(result.body)}`);
  }
  return { granted: true, available: STARTING_CREDITS, delta };
}

async function main() {
  assertConfig();

  console.log('Seeding synthetic EDXSO studio users (example.test only)...');
  const summary = [];

  for (const spec of USERS) {
    const user = await createOrUpdateUser(spec);
    const userId = user.id;
    if (!userId) throw new Error(`No user id returned for ${spec.email}`);

    await upsertProfile(userId, spec);
    await ensureCreditAccount(userId);
    const grant = await grantStartingCredits(userId, spec.email);

    summary.push({
      key: spec.key,
      email: spec.email,
      role: spec.role,
      userId,
      password: '[redacted — see local .env]',
      creditsGrantedThisRun: grant.granted ? grant.delta : 0,
      availableBalanceTarget: STARTING_CREDITS,
    });
  }

  console.log(JSON.stringify({ seeded: summary }, null, 2));
  console.log('Seed complete. Use these accounts only against this demo project.');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
