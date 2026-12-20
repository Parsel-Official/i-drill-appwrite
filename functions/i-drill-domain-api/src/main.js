const { Client, ID, Query, TablesDB } = require('node-appwrite');

function bodyOf(req) {
  if (req.bodyJson && typeof req.bodyJson === 'object') return req.bodyJson;
  if (typeof req.bodyRaw === 'string') {
    try { return JSON.parse(req.bodyRaw); } catch { return {}; }
  }
  return {};
}

function requiredString(value, field, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw Object.assign(new Error(`Invalid ${field}`), { status: 400, code: 'invalid_input' });
  }
  return value.trim();
}

function optionalString(value, max = 2000) {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > max) {
    throw Object.assign(new Error('Invalid text field'), { status: 400, code: 'invalid_input' });
  }
  return value;
}

function parseJson(value, fallback = {}) {
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

function makeServices(apiKey) {
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(apiKey);
  return { tables: new TablesDB(client) };
}

function tableIds() {
  return {
    databaseId: process.env.APPWRITE_DATABASE_ID,
    alerts: process.env.APPWRITE_MAINTENANCE_ALERTS_TABLE_ID,
    schedules: process.env.APPWRITE_MAINTENANCE_SCHEDULES_TABLE_ID,
    predictions: process.env.APPWRITE_PREDICTION_HISTORY_TABLE_ID,
    reports: process.env.APPWRITE_REPORT_SNAPSHOTS_TABLE_ID,
    models: process.env.APPWRITE_MODEL_REGISTRY_TABLE_ID,
    runs: process.env.APPWRITE_MODEL_RUNS_TABLE_ID,
    telemetry: process.env.APPWRITE_TELEMETRY_TABLE_ID,
  };
}

async function listOwned(tables, databaseId, tableId, userId, rigId, sortField) {
  const queries = [Query.equal('owner_user_id', userId)];
  if (rigId) queries.push(Query.equal('rig_id', rigId));
  if (sortField) queries.push(Query.orderDesc(sortField));
  const result = await tables.listRows({ databaseId, tableId, queries, limit: 100 });
  return { rows: result.rows ?? [], total: result.total ?? 0 };
}

async function getOwned(tables, databaseId, tableId, rowId, userId) {
  const row = await tables.getRow({ databaseId, tableId, rowId });
  if (row.owner_user_id !== userId) {
    throw Object.assign(new Error('Record not found'), { status: 404, code: 'not_found' });
  }
  return row;
}

function parseSensorRow(row) {
  const payload = parseJson(row.payload, null);
  if (!payload || typeof payload !== 'object') return null;
  return { ...payload, timestamp: row.timestamp || payload.timestamp };
}

async function readTelemetry(tables, ids, rigId, startTime, endTime) {
  const queries = [Query.equal('rig_id', rigId)];
  if (startTime) queries.push(Query.greaterThanEqual('timestamp', startTime));
  if (endTime) queries.push(Query.lessThanEqual('timestamp', endTime));
  queries.push(Query.orderAsc('timestamp'));
  const result = await tables.listRows({
    databaseId: ids.databaseId,
    tableId: ids.telemetry,
    queries,
    limit: 1000,
  });
  return (result.rows ?? []).map(parseSensorRow).filter(Boolean);
}

function numericValues(rows, key) {
  return rows.map((row) => Number(row[key])).filter(Number.isFinite);
}

function stats(values) {
  if (!values.length) return { min: null, max: null, average: null, current: null };
  return {
    min: Math.min(...values),
    max: Math.max(...values),
    average: values.reduce((sum, value) => sum + value, 0) / values.length,
    current: values[values.length - 1],
  };
}

function bucketKey(timestamp, bucket) {
  const date = new Date(timestamp);
  if (bucket === 'day') return date.toISOString().slice(0, 10);
  if (bucket === 'week') {
    const day = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - day);
    return date.toISOString().slice(0, 10);
  }
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

async function saveReport(tables, ids, userId, rigId, reportType, payload, startTime, endTime) {
  await tables.createRow({
    databaseId: ids.databaseId,
    tableId: ids.reports,
    rowId: ID.unique(),
    data: {
      owner_user_id: userId,
      rig_id: rigId,
      report_type: reportType,
      generated_at: new Date().toISOString(),
      ...(startTime ? { start_time: startTime } : {}),
      ...(endTime ? { end_time: endTime } : {}),
      payload: JSON.stringify(payload),
    },
  });
}

module.exports = async ({ req, res, log, error }) => {
  const userId = req.headers?.['x-appwrite-user-id'];
  const apiKey = req.headers?.['x-appwrite-key'];
  const body = bodyOf(req);
  const action = body.action;

  if (!userId) return res.json({ ok: false, code: 'authentication_required' }, 401);
  if (!apiKey) return res.json({ ok: false, code: 'function_key_missing' }, 500);

  const ids = tableIds();
  if (Object.values(ids).some((value) => !value)) {
    error('Domain API table configuration is incomplete.');
    return res.json({ ok: false, code: 'server_misconfigured' }, 500);
  }

  const { tables } = makeServices(apiKey);

  try {
    // Maintenance: alerts
    if (action === 'maintenance.alerts.list') {
      const result = await listOwned(tables, ids.databaseId, ids.alerts, userId, body.rigId, 'created_at');
      return res.json({ ok: true, ...result });
    }

    if (action === 'maintenance.alerts.create') {
      const data = {
        owner_user_id: userId,
        rig_id: requiredString(body.rig_id, 'rig_id', 64),
        component: requiredString(body.component, 'component', 100),
        alert_type: requiredString(body.alert_type, 'alert_type', 64),
        severity: requiredString(body.severity, 'severity', 16).toLowerCase(),
        message: requiredString(body.message, 'message', 4000),
        created_at: new Date().toISOString(),
        acknowledged: false,
        resolved: false,
        ...(body.predicted_failure_time ? { predicted_failure_time: new Date(body.predicted_failure_time).toISOString() } : {}),
      };
      if (!['low', 'medium', 'high', 'critical'].includes(data.severity)) {
        return res.json({ ok: false, code: 'invalid_severity' }, 400);
      }
      const row = await tables.createRow({ databaseId: ids.databaseId, tableId: ids.alerts, rowId: ID.unique(), data });
      return res.json({ ok: true, alert: row }, 201);
    }

    // Maintenance: schedules
    if (action === 'maintenance.schedules.list') {
      const result = await listOwned(tables, ids.databaseId, ids.schedules, userId, body.rigId, 'scheduled_date');
      return res.json({ ok: true, ...result });
    }

    if (action === 'maintenance.schedules.create') {
      const duration = Number(body.estimated_duration_hours);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 720) {
        return res.json({ ok: false, code: 'invalid_duration' }, 400);
      }
      const scheduledDate = new Date(body.scheduled_date);
      if (!Number.isFinite(scheduledDate.getTime())) return res.json({ ok: false, code: 'invalid_scheduled_date' }, 400);
      const status = body.status || 'scheduled';
      if (!['scheduled', 'in_progress', 'completed', 'cancelled'].includes(status)) {
        return res.json({ ok: false, code: 'invalid_status' }, 400);
      }
      const priority = body.priority || 'medium';
      if (!['low', 'medium', 'high'].includes(priority)) return res.json({ ok: false, code: 'invalid_priority' }, 400);
      const data = {
        owner_user_id: userId,
        rig_id: requiredString(body.rig_id, 'rig_id', 64),
        component: requiredString(body.component, 'component', 100),
        maintenance_type: requiredString(body.maintenance_type, 'maintenance_type', 64),
        scheduled_date: scheduledDate.toISOString(),
        estimated_duration_hours: duration,
        priority,
        status,
        created_at: new Date().toISOString(),
        ...(optionalString(body.assigned_to, 100) ? { assigned_to: body.assigned_to.trim() } : {}),
        ...(optionalString(body.notes, 4000) ? { notes: body.notes } : {}),
      };
      const row = await tables.createRow({ databaseId: ids.databaseId, tableId: ids.schedules, rowId: ID.unique(), data });
      return res.json({ ok: true, schedule: row }, 201);
    }

    if (action === 'maintenance.schedules.update') {
      const rowId = requiredString(body.scheduleId, 'scheduleId', 36);
      const current = await getOwned(tables, ids.databaseId, ids.schedules, rowId, userId);
      const patch = {};
      for (const key of ['component', 'maintenance_type', 'priority', 'status', 'assigned_to', 'notes']) {
        if (body.data && Object.prototype.hasOwnProperty.call(body.data, key)) patch[key] = body.data[key];
      }
      if (body.data?.scheduled_date) patch.scheduled_date = new Date(body.data.scheduled_date).toISOString();
      if (body.data?.estimated_duration_hours !== undefined) {
        const value = Number(body.data.estimated_duration_hours);
        if (!Number.isFinite(value) || value <= 0 || value > 720) return res.json({ ok: false, code: 'invalid_duration' }, 400);
        patch.estimated_duration_hours = value;
      }
      if (patch.status && !['scheduled', 'in_progress', 'completed', 'cancelled'].includes(patch.status)) {
        return res.json({ ok: false, code: 'invalid_status' }, 400);
      }
      if (patch.priority && !['low', 'medium', 'high'].includes(patch.priority)) return res.json({ ok: false, code: 'invalid_priority' }, 400);
      const updated = await tables.updateRow({ databaseId: ids.databaseId, tableId: ids.schedules, rowId, data: patch });
      return res.json({ ok: true, schedule: updated });
    }

    if (action === 'maintenance.schedules.delete') {
      const rowId = requiredString(body.scheduleId, 'scheduleId', 36);
      await getOwned(tables, ids.databaseId, ids.schedules, rowId, userId);
      await tables.deleteRow({ databaseId: ids.databaseId, tableId: ids.schedules, rowId });
      return res.json({ ok: true, deleted: rowId });
    }

    // Prediction history is supported; RUL inference requires an evaluated model artifact.
    if (action === 'predictions.history.list') {
      const result = await listOwned(tables, ids.databaseId, ids.predictions, userId, body.rigId, 'timestamp');
      return res.json({ ok: true, ...result });
    }

    if (action === 'predictions.rul') {
      return res.json({
        ok: false,
        code: 'model_not_deployed',
        message: 'No validated RUL model artifact is registered for this project. No synthetic ML prediction was generated.',
      }, 409);
    }

    // Reporting: telemetry-derived performance and trend summaries.
    if (action === 'reporting.performance' || action === 'reporting.trends') {
      const rigId = requiredString(body.rigId, 'rigId', 64);
      const startTime = body.startTime ? new Date(body.startTime).toISOString() : undefined;
      const endTime = body.endTime ? new Date(body.endTime).toISOString() : undefined;
      if (startTime && endTime && Date.parse(startTime) > Date.parse(endTime)) {
        return res.json({ ok: false, code: 'invalid_time_range' }, 400);
      }
      const rows = await readTelemetry(tables, ids, rigId, startTime, endTime);
      if (!rows.length) return res.json({ ok: false, code: 'no_telemetry' }, 404);

      if (action === 'reporting.performance') {
        const payload = {
          success: true,
          source: 'appwrite_telemetry',
          sample_count: rows.length,
          summary: { key_insights: [`${rigId}: report computed from ${rows.length} stored telemetry samples.`] },
          current_metrics: {
            rop_efficiency: null,
            energy_efficiency: null,
            drilling_efficiency_index: null,
          },
          statistics: {
            rop_stats: stats(numericValues(rows, 'rop')),
            wob_stats: stats(numericValues(rows, 'wob')),
            rpm_stats: stats(numericValues(rows, 'rpm')),
            torque_stats: stats(numericValues(rows, 'torque')),
            depth_range: stats(numericValues(rows, 'depth')),
          },
          limitations: ['Efficiency percentages require calibrated rig-specific baselines and are intentionally not fabricated.'],
        };
        await saveReport(tables, ids, userId, rigId, 'performance', payload, startTime, endTime);
        return res.json({ success: true, source: 'appwrite_telemetry', report: payload });
      }

      const parameter = requiredString(body.parameter || 'rop', 'parameter', 32);
      const allowed = ['rop', 'wob', 'rpm', 'torque', 'depth', 'mud_pressure', 'pump_pressure'];
      if (!allowed.includes(parameter)) return res.json({ ok: false, code: 'unsupported_parameter' }, 400);
      const bucket = ['hour', 'day', 'week'].includes(body.timeBucket) ? body.timeBucket : 'hour';
      const groups = new Map();
      for (const row of rows) {
        const key = bucketKey(row.timestamp, bucket);
        if (!groups.has(key)) groups.set(key, []);
        const value = Number(row[parameter]);
        if (Number.isFinite(value)) groups.get(key).push(value);
      }
      const trendData = [...groups.entries()].map(([timestamp, values]) => ({
        timestamp,
        ...stats(values),
      }));
      const first = trendData[0]?.average;
      const last = trendData[trendData.length - 1]?.average;
      const changePercent = first && Number.isFinite(last) ? ((last - first) / Math.abs(first)) * 100 : 0;
      const payload = {
        trend_summary: { direction: changePercent > 1 ? 'increasing' : changePercent < -1 ? 'decreasing' : 'stable', change_percent: changePercent },
        trend_data: trendData,
        parameter,
        time_bucket: bucket,
        sample_count: rows.length,
      };
      await saveReport(tables, ids, userId, rigId, 'trends', payload, startTime, endTime);
      return res.json({ success: true, source: 'appwrite_telemetry', report: payload });
    }

    if (action === 'reporting.cost') {
      return res.json({
        ok: false,
        code: 'cost_inputs_not_configured',
        message: 'Cost reports require approved time, energy, materials, and AFE cost inputs. No placeholder costs are returned.',
      }, 409);
    }

    // MLOps metadata: registry and run tracking, not model training.
    if (action === 'mlops.models.list') {
      const result = await listOwned(tables, ids.databaseId, ids.models, userId, undefined, 'created_at');
      return res.json({ ok: true, ...result });
    }

    if (action === 'mlops.models.register') {
      const modelName = requiredString(body.model_name, 'model_name', 100);
      const version = requiredString(body.model_version, 'model_version', 32);
      const modelType = requiredString(body.model_type, 'model_type', 32);
      const stage = body.stage || 'candidate';
      if (!['candidate', 'staging', 'production', 'archived'].includes(stage)) {
        return res.json({ ok: false, code: 'invalid_stage' }, 400);
      }
      const metrics = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
      const artifactId = optionalString(body.artifact_file_id, 36);
      if (stage === 'production' && (!artifactId || metrics.validation_passed !== true)) {
        return res.json({ ok: false, code: 'production_gate_failed', message: 'Production requires an artifact and explicit validation_passed=true evidence.' }, 409);
      }
      const row = await tables.createRow({
        databaseId: ids.databaseId,
        tableId: ids.models,
        rowId: ID.unique(),
        data: {
          owner_user_id: userId,
          model_name: modelName,
          model_version: version,
          model_type: modelType,
          stage,
          created_at: new Date().toISOString(),
          created_by: userId,
          ...(artifactId ? { artifact_file_id: artifactId } : {}),
          metrics: JSON.stringify(metrics),
          parameters: JSON.stringify(body.parameters && typeof body.parameters === 'object' ? body.parameters : {}),
        },
      });
      return res.json({ ok: true, model: row }, 201);
    }

    if (action === 'mlops.models.promote') {
      const model = await getOwned(tables, ids.databaseId, ids.models, requiredString(body.modelId, 'modelId', 36), userId);
      const stage = requiredString(body.stage, 'stage', 24);
      if (!['candidate', 'staging', 'production', 'archived'].includes(stage)) return res.json({ ok: false, code: 'invalid_stage' }, 400);
      const metrics = parseJson(model.metrics, {});
      if (stage === 'production' && (!model.artifact_file_id || metrics.validation_passed !== true)) {
        return res.json({ ok: false, code: 'production_gate_failed', message: 'Production requires an artifact and explicit validation_passed=true evidence.' }, 409);
      }
      const updated = await tables.updateRow({ databaseId: ids.databaseId, tableId: ids.models, rowId: model.$id, data: { stage } });
      return res.json({ ok: true, model: updated });
    }

    if (action === 'mlops.runs.list') {
      const result = await listOwned(tables, ids.databaseId, ids.runs, userId, undefined, 'started_at');
      return res.json({ ok: true, ...result });
    }

    if (action === 'mlops.training.request') {
      const modelName = requiredString(body.model_name, 'model_name', 100);
      const experimentName = requiredString(body.experiment_name || 'i-drill-training', 'experiment_name', 100);
      const row = await tables.createRow({
        databaseId: ids.databaseId,
        tableId: ids.runs,
        rowId: ID.unique(),
        data: {
          owner_user_id: userId,
          model_name: modelName,
          experiment_name: experimentName,
          status: 'blocked_no_runtime',
          started_at: new Date().toISOString(),
          parameters: JSON.stringify(body.parameters && typeof body.parameters === 'object' ? body.parameters : {}),
          metrics: JSON.stringify({}),
          error: 'Appwrite Functions are request-oriented and the project has no approved persistent/ML training runtime configured. No training was started.',
        },
      });
      return res.json({ ok: false, code: 'training_runtime_unavailable', run: row }, 409);
    }

    return res.json({ ok: false, code: 'unknown_action' }, 400);
  } catch (cause) {
    const status = Number(cause?.status) || Number(cause?.code) || 500;
    if (status >= 500) error(cause);
    else log(`Rejected domain API request: ${cause.message}`);
    return res.json({ ok: false, code: cause?.code || 'request_failed', message: cause?.message || 'Request failed' }, status);
  }
};
