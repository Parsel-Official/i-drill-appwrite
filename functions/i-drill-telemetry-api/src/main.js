const { createHash, randomUUID } = require('node:crypto');
const { Client, ID, Query, TablesDB } = require('node-appwrite');
const { handleDomainAction } = require('./domain');

const LEASE_TTL_MS = 12_000;

function jsonBody(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  if (typeof req.bodyRaw === 'string' && req.bodyRaw.length) {
    try { return JSON.parse(req.bodyRaw); } catch { return {}; }
  }
  return {};
}

function leaseRowId(rigId) {
  return 'lease_' + createHash('sha256').update(rigId).digest('hex').slice(0, 24);
}

function isNotFound(error) {
  return Number(error?.code) === 404;
}

function isConflict(error) {
  return Number(error?.code) === 409 || /conflict|already exists|unique/i.test(String(error?.message ?? ''));
}


function generateSensorSample(sequence) {
  const variation = () => 1 + (Math.random() - 0.5) * 0.1;
  const anomaly = Math.random() < 0.2;
  const now = Date.now();
  const value = (base, min, max, multiplier = 1) =>
    Math.max(min, Math.min(max, base * variation() * multiplier));
  const anomalyMultiplier = anomaly ? 1 + Math.random() * 0.5 : 1;

  return {
    timestamp: new Date(now).toISOString(),
    sequence,
    depth: 5000 + Math.sin(now / 10000) * 10,
    wob: value(45000, 35000, 55000, anomalyMultiplier),
    rpm: value(150, 100, 200, anomalyMultiplier),
    torque: value(8000, 6000, 10000, anomalyMultiplier),
    rop: value(25.5, 15, 35),
    mud_flow: value(Math.random() < 0.1 ? 750 : 650, 500, 800),
    mud_pressure: value(2800, 2000, 3600),
    mud_temperature: anomaly ? 90 + Math.random() * 5 : 75 + Math.random() * 5,
    bit_temperature: anomaly ? 125 + Math.random() * 10 : 110 + Math.random() * 10,
    motor_temperature: anomaly ? 105 + Math.random() * 10 : 85 + Math.random() * 10,
    surface_temperature: 25 + Math.random() * 5,
    internal_temperature: 95 + Math.random() * 10,
    pump_pressure: anomaly ? 3600 + Math.random() * 200 : value(3200, 2500, 3500),
    annulus_pressure: value(2500, 1800, 3000),
    standpipe_pressure: value(3000, 2200, 3500),
    casing_pressure: value(2400, 1800, 3000),
    flow_in: value(650, 500, 800),
    flow_out: value(645, 500, 800),
    hook_load: 125000 + Math.random() * 5000,
    block_position: 500 + Math.sin(now / 5000) * 5,
    status: anomaly ? 'anomaly' : 'normal'
  };
}

function makeClient(apiKey) {
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(apiKey);
  return { tables: new TablesDB(client) };
}

async function listActiveRigSessions(tables, databaseId, sessionsTableId, rigId, now) {
  const result = await tables.listRows({
    databaseId,
    tableId: sessionsTableId,
    queries: [Query.equal('rig_id', rigId)],
    limit: 100
  });
  const active = [];
  for (const session of result.rows ?? []) {
    if (session.status === 'active' && Date.parse(session.expires_at) > now) {
      active.push(session);
    } else if (Date.parse(session.expires_at) <= now) {
      try {
        await tables.deleteRow({ databaseId, tableId: sessionsTableId, rowId: session.$id });
      } catch (cleanupError) {
        if (!isNotFound(cleanupError)) throw cleanupError;
      }
    }
  }
  return active;
}

async function finishTransaction(tables, transactionId, commit) {
  if (commit) {
    await tables.updateTransaction({ transactionId, commit: true });
  } else {
    await tables.updateTransaction({ transactionId, rollback: true });
  }
}

module.exports = async ({ req, res, log, error }) => {
  const body = jsonBody(req);
  const isDomainAction = typeof body.action === 'string' &&
    /^(maintenance\.|predictions\.|reporting\.|mlops\.)/.test(body.action);
  if (isDomainAction) {
    const domainUserId = req.headers?.['x-appwrite-user-id'];
    const domainApiKey = req.headers?.['x-appwrite-key'];
    if (!domainUserId) return res.json({ ok: false, code: 'authentication_required' }, 401);
    if (!domainApiKey) return res.json({ ok: false, code: 'function_key_missing' }, 500);
    try {
      const { tables } = makeClient(domainApiKey);
      return await handleDomainAction({
        tables,
        body,
        userId: domainUserId,
        res,
        log,
        error
      });
    } catch (cause) {
      error(cause);
      return res.json({ ok: false, code: 'domain_api_failed' }, 500);
    }
  }
  const action = ['heartbeat', 'release', 'status'].includes(body.action) ? body.action : 'invalid';
  const rigId = typeof body.rigId === 'string' ? body.rigId.trim() : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const userId = req.headers?.['x-appwrite-user-id'];

  if (!userId || !rigId || rigId.length > 64 || action === 'invalid' || (action !== 'status' && (!sessionId || sessionId.length > 36))) {
    return res.json({ ok: false, code: 'invalid_request' }, 400);
  }

  const databaseId = process.env.APPWRITE_DATABASE_ID;
  const telemetryTableId = process.env.APPWRITE_TELEMETRY_TABLE_ID;
  const leaseTableId = process.env.APPWRITE_LEASE_TABLE_ID;
  const sessionsTableId = process.env.APPWRITE_DASHBOARD_SESSIONS_TABLE_ID;
  if (!databaseId || !telemetryTableId || !leaseTableId || !sessionsTableId) {
    error('Missing database/table environment variables.');
    return res.json({ ok: false, code: 'server_misconfigured' }, 500);
  }

  const ephemeralKey = req.headers?.['x-appwrite-key'];
  if (!ephemeralKey) return res.json({ ok: false, code: 'missing_function_key' }, 500);
  const { tables } = makeClient(ephemeralKey);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const leaseId = leaseRowId(rigId);

  try {
    const activeSessions = await listActiveRigSessions(tables, databaseId, sessionsTableId, rigId, now);
    const activeIds = new Set(activeSessions.map((session) => session.session_id));

    if (action === 'heartbeat') {
      let callerSession = null;
      try {
        callerSession = await tables.getRow({
          databaseId,
          tableId: sessionsTableId,
          rowId: sessionId
        });
      } catch (sessionError) {
        if (isNotFound(sessionError)) return res.json({ ok: false, code: 'session_not_active' }, 403);
        throw sessionError;
      }
      if (callerSession.owner_user_id !== userId || callerSession.rig_id !== rigId || callerSession.status !== 'active') {
        return res.json({ ok: false, code: 'session_not_active' }, 403);
      }
      await tables.updateRow({
        databaseId,
        tableId: sessionsTableId,
        rowId: sessionId,
        data: {
          last_seen: nowIso,
          expires_at: new Date(now + LEASE_TTL_MS).toISOString()
        }
      });
    }

    if (action === 'status' && sessionId) {
      const callerSession = activeSessions.find((session) => session.session_id === sessionId);
      if (!callerSession || callerSession.owner_user_id !== userId) {
        return res.json({ ok: false, code: 'session_not_active' }, 403);
      }
    }

    if (action === 'status') {
      let currentLease = null;
      try {
        currentLease = await tables.getRow({
          databaseId,
          tableId: leaseTableId,
          rowId: leaseId
        });
      } catch (readError) {
        if (!isNotFound(readError)) throw readError;
      }
      return res.json({
        ok: true,
        activeCount: activeSessions.length,
        ownerIsCaller: Boolean(currentLease && currentLease.owner_presence_id === sessionId),
        leaseSequence: Number(currentLease?.sequence) || 0,
        leaseExpiresAt: currentLease?.expires_at ?? null,
        state: currentLease ? 'running' : 'stopped'
      });
    }

    const transaction = await tables.createTransaction({ ttl: 60 });
    const transactionId = transaction.$id;
    let lease = null;

    try {
      try {
        lease = await tables.getRow({
          databaseId,
          tableId: leaseTableId,
          rowId: leaseId
        });
      } catch (readError) {
        if (!isNotFound(readError)) throw readError;
      }

      if (action === 'release') {
        if (lease && lease.owner_presence_id === sessionId && lease.owner_user_id === userId) {
          if (activeSessions.length === 0) {
            await tables.deleteRow({
              databaseId,
              tableId: leaseTableId,
              rowId: leaseId,
              transactionId
            });
            await finishTransaction(tables, transactionId, true);
            return res.json({ ok: true, state: 'stopped' });
          }

          // Keep the sequence row while other viewers remain so the next tab
          // takes over without resetting the producer sequence.
          await tables.updateRow({
            databaseId,
            tableId: leaseTableId,
            rowId: leaseId,
            data: {
              owner_presence_id: '',
              owner_user_id: '',
              lease_token: randomUUID(),
              last_heartbeat: nowIso,
              expires_at: nowIso
            },
            transactionId
          });
          await finishTransaction(tables, transactionId, true);
          return res.json({ ok: true, state: 'handover_pending' });
        }
        if (lease && activeSessions.length === 0) {
          await tables.deleteRow({ databaseId, tableId: leaseTableId, rowId: leaseId, transactionId });
          await finishTransaction(tables, transactionId, true);
          return res.json({ ok: true, state: 'stopped' });
        }
        await finishTransaction(tables, transactionId, false);
        return res.json({ ok: true, state: activeSessions.length ? 'running' : 'stopped' });
      }

      if (activeSessions.length === 0) {
        if (lease) {
          await tables.deleteRow({ databaseId, tableId: leaseTableId, rowId: leaseId, transactionId });
          await finishTransaction(tables, transactionId, true);
        } else {
          await finishTransaction(tables, transactionId, false);
        }
        return res.json({ ok: true, state: 'stopped' });
      }

      const ownerStillActive = lease && activeIds.has(lease.owner_presence_id);
      const leaseExpired = !lease || Date.parse(lease.expires_at) <= now || !ownerStillActive;
      if (lease && !leaseExpired && lease.owner_presence_id !== sessionId) {
        await finishTransaction(tables, transactionId, false);
        return res.json({ ok: true, state: 'standby', leaseExpiresAt: lease.expires_at });
      }

      const token = lease && !leaseExpired && lease.owner_presence_id === sessionId
        ? lease.lease_token
        : randomUUID();
      const sequence = (Number(lease?.sequence) || 0) + 1;
      const expiresAt = new Date(now + LEASE_TTL_MS).toISOString();
      const leaseData = {
        rig_id: rigId,
        owner_presence_id: sessionId,
        owner_user_id: userId,
        lease_token: token,
        expires_at: expiresAt,
        last_heartbeat: nowIso,
        sequence
      };

      if (lease) {
        await tables.updateRow({
          databaseId,
          tableId: leaseTableId,
          rowId: leaseId,
          data: leaseData,
          transactionId
        });
      } else {
        await tables.createRow({
          databaseId,
          tableId: leaseTableId,
          rowId: leaseId,
          data: leaseData,
          transactionId
        });
      }

      const sample = generateSensorSample(sequence);
      await tables.createRow({
        databaseId,
        tableId: telemetryTableId,
        rowId: ID.unique(),
        data: {
          rig_id: rigId,
          timestamp: sample.timestamp,
          sequence,
          payload: JSON.stringify(sample)
        },
        transactionId
      });

      await finishTransaction(tables, transactionId, true);
      log(`Produced telemetry for ${rigId}; owner=${sessionId}; sequence=${sequence}`);
      return res.json({
        ok: true,
        state: 'producing',
        ownerSessionId: sessionId,
        leaseExpiresAt: expiresAt,
        sequence
      });
    } catch (transactionError) {
      try { await finishTransaction(tables, transactionId, false); } catch {}
      if (isConflict(transactionError)) {
        return res.json({ ok: true, state: 'contended' }, 409);
      }
      throw transactionError;
    }
  } catch (cause) {
    error(cause);
    return res.json({ ok: false, code: 'telemetry_function_failed' }, 500);
  }
};
