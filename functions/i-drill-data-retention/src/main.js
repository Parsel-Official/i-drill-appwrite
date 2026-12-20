const RETENTION_DAYS = Number(process.env.TELEMETRY_RETENTION_DAYS || 7);
const PAGE_SIZE = 100;
const MAX_BATCHES = 100;

function getApiKey(req) {
  return req.headers?.['x-appwrite-key'] || process.env.APPWRITE_FUNCTION_API_KEY;
}

function queryString(cutoff) {
  const params = new URLSearchParams();
  params.append('queries[]', JSON.stringify({
    method: 'lessThan',
    attribute: 'timestamp',
    values: [cutoff]
  }));
  return params.toString();
}

async function appwriteRequest(endpoint, projectId, apiKey, path, method = 'GET') {
  const response = await fetch(endpoint.replace(/\/$/, '') + path, {
    method,
    headers: {
      'X-Appwrite-Project': projectId,
      'X-Appwrite-Key': apiKey,
      'Content-Type': 'application/json'
    }
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Appwrite API ${response.status}: ${detail}`);
  }
  return response.status === 204 ? null : response.json();
}

module.exports = async ({ req, res, log, error }) => {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const apiKey = getApiKey(req);
  const databaseId = process.env.APPWRITE_DATABASE_ID;
  const tableId = process.env.APPWRITE_TELEMETRY_TABLE_ID;

  if (!endpoint || !projectId || !apiKey || !databaseId || !tableId) {
    error('Missing Appwrite execution context or telemetry configuration.');
    return res.json({ ok: false, code: 'server_misconfigured' }, 500);
  }
  if (!Number.isInteger(RETENTION_DAYS) || RETENTION_DAYS < 1 || RETENTION_DAYS > 365) {
    error('TELEMETRY_RETENTION_DAYS must be an integer between 1 and 365.');
    return res.json({ ok: false, code: 'invalid_retention_policy' }, 500);
  }

  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const path = `/tablesdb/${encodeURIComponent(databaseId)}/tables/${encodeURIComponent(tableId)}/rows?${queryString(cutoff)}`;

  try {
    const countResult = await appwriteRequest(endpoint, projectId, apiKey, path + '&limit=1');
    const matched = Number(countResult?.total || 0);
    if (matched === 0) {
      log(`Retention completed: no telemetry older than ${RETENTION_DAYS} days.`);
      return res.json({ ok: true, retentionDays: RETENTION_DAYS, cutoff, matched: 0, deleted: 0 });
    }

    // Appwrite's bulk delete endpoint applies the same query server-side.
    await appwriteRequest(endpoint, projectId, apiKey, path, 'DELETE');
    log(`Retention completed: removed ${matched} telemetry rows older than ${RETENTION_DAYS} days.`);
    return res.json({ ok: true, retentionDays: RETENTION_DAYS, cutoff, matched, deleted: matched });
  } catch (cause) {
    error(cause);
    return res.json({ ok: false, code: 'retention_failed' }, 500);
  }
};
