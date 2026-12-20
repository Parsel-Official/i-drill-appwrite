const { ID, Query } = require('node-appwrite');

function fail(message, status = 400, code = 'invalid_input') {
  return Object.assign(new Error(message), { status, code });
}

function requiredString(value, field, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw fail(`Invalid ${field}`);
  return value.trim();
}

function optionalText(value, max = 4000) {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > max) throw fail('Invalid text field');
  return value;
}

function jsonValue(value, fallback = {}) {
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value); } catch { return fallback; }
}

const ids = () => ({
  databaseId: process.env.APPWRITE_DATABASE_ID,
  alerts: process.env.APPWRITE_MAINTENANCE_ALERTS_TABLE_ID,
  schedules: process.env.APPWRITE_MAINTENANCE_SCHEDULES_TABLE_ID,
  predictions: process.env.APPWRITE_PREDICTION_HISTORY_TABLE_ID,
  reports: process.env.APPWRITE_REPORT_SNAPSHOTS_TABLE_ID,
  models: process.env.APPWRITE_MODEL_REGISTRY_TABLE_ID,
  runs: process.env.APPWRITE_MODEL_RUNS_TABLE_ID,
  telemetry: process.env.APPWRITE_TELEMETRY_TABLE_ID,
});

async function listOwned(tables, tableId, userId, rigId, sortField) {
  const config = ids();
  const queries = [Query.equal('owner_user_id', userId)];
  if (rigId) queries.push(Query.equal('rig_id', rigId));
  if (sortField) queries.push(Query.orderDesc(sortField));
  const result = await tables.listRows({ databaseId: config.databaseId, tableId, queries, limit: 100 });
  return { rows: result.rows ?? [], total: result.total ?? 0 };
}

async function getOwned(tables, tableId, rowId, userId) {
  const config = ids();
  const row = await tables.getRow({ databaseId: config.databaseId, tableId, rowId });
  if (row.owner_user_id !== userId) throw fail('Record not found', 404, 'not_found');
  return row;
}

function parseSensorRow(row) {
  const data = jsonValue(row.payload, null);
  return data && typeof data === 'object' ? { ...data, timestamp: row.timestamp || data.timestamp } : null;
}

async function telemetryRows(tables, rigId, startTime, endTime) {
  const config = ids();
  const queries = [Query.equal('rig_id', rigId)];
  if (startTime) queries.push(Query.greaterThanEqual('timestamp', startTime));
  if (endTime) queries.push(Query.lessThanEqual('timestamp', endTime));
  queries.push(Query.orderAsc('timestamp'));
  const result = await tables.listRows({ databaseId: config.databaseId, tableId: config.telemetry, queries, limit: 1000 });
  return (result.rows ?? []).map(parseSensorRow).filter(Boolean);
}

function values(rows, key) {
  return rows.map((row) => Number(row[key])).filter(Number.isFinite);
}

function summary(numbers) {
  if (!numbers.length) return { min: null, max: null, average: null, current: null };
  return {
    min: Math.min(...numbers),
    max: Math.max(...numbers),
    average: numbers.reduce((sum, n) => sum + n, 0) / numbers.length,
    current: numbers[numbers.length - 1],
  };
}

function bucket(timestamp, kind) {
  const date = new Date(timestamp);
  if (kind === 'day') return date.toISOString().slice(0, 10);
  if (kind === 'week') {
    const offset = (date.getUTCDay() + 6) % 7;
    date.setUTCDate(date.getUTCDate() - offset);
    return date.toISOString().slice(0, 10);
  }
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

async function saveReport(tables, userId, rigId, type, payload, startTime, endTime) {
  const config = ids();
  await tables.createRow({
    databaseId: config.databaseId,
    tableId: config.reports,
    rowId: ID.unique(),
    data: {
      owner_user_id: userId,
      rig_id: rigId,
      report_type: type,
      generated_at: new Date().toISOString(),
      ...(startTime ? { start_time: startTime } : {}),
      ...(endTime ? { end_time: endTime } : {}),
      payload: JSON.stringify(payload),
    },
  });
}

async function handleDomainAction({ tables, body, userId, res, log, error }) {
  const config = ids();
  if (Object.values(config).some((value) => !value)) {
    error('Domain table environment variables are incomplete.');
    return res.json({ ok: false, code: 'domain_api_misconfigured' }, 500);
  }

  try {
    switch (body.action) {
      case 'maintenance.alerts.list': {
        const result = await listOwned(tables, config.alerts, userId, body.rigId, 'created_at');
        return res.json({ ok: true, ...result });
      }
      case 'maintenance.alerts.create': {
        const severity = requiredString(body.severity, 'severity', 16).toLowerCase();
        if (!['low', 'medium', 'high', 'critical'].includes(severity)) throw fail('Invalid severity');
        const data = {
          owner_user_id: userId,
          rig_id: requiredString(body.rig_id, 'rig_id', 64),
          component: requiredString(body.component, 'component', 100),
          alert_type: requiredString(body.alert_type, 'alert_type', 64),
          severity,
          message: requiredString(body.message, 'message', 4000),
          created_at: new Date().toISOString(),
          acknowledged: false,
          resolved: false,
          ...(body.predicted_failure_time ? { predicted_failure_time: new Date(body.predicted_failure_time).toISOString() } : {}),
        };
        const row = await tables.createRow({ databaseId: config.databaseId, tableId: config.alerts, rowId: ID.unique(), data });
        return res.json({ ok: true, alert: row }, 201);
      }
      case 'maintenance.schedules.list': {
        const result = await listOwned(tables, config.schedules, userId, body.rigId, 'scheduled_date');
        return res.json({ ok: true, ...result });
      }
      case 'maintenance.schedules.create': {
        const duration = Number(body.estimated_duration_hours);
        const scheduled = new Date(body.scheduled_date);
        if (!Number.isFinite(duration) || duration <= 0 || duration > 720) throw fail('Invalid maintenance duration');
        if (!Number.isFinite(scheduled.getTime())) throw fail('Invalid scheduled date');
        const priority = body.priority || 'medium';
        const status = body.status || 'scheduled';
        if (!['low', 'medium', 'high'].includes(priority)) throw fail('Invalid priority');
        if (!['scheduled', 'in_progress', 'completed', 'cancelled'].includes(status)) throw fail('Invalid schedule status');
        const data = {
          owner_user_id: userId,
          rig_id: requiredString(body.rig_id, 'rig_id', 64),
          component: requiredString(body.component, 'component', 100),
          maintenance_type: requiredString(body.maintenance_type, 'maintenance_type', 64),
          scheduled_date: scheduled.toISOString(),
          estimated_duration_hours: duration,
          priority,
          status,
          created_at: new Date().toISOString(),
          ...(optionalText(body.assigned_to, 100) ? { assigned_to: body.assigned_to.trim() } : {}),
          ...(optionalText(body.notes) ? { notes: body.notes } : {}),
        };
        const row = await tables.createRow({ databaseId: config.databaseId, tableId: config.schedules, rowId: ID.unique(), data });
        return res.json({ ok: true, schedule: row }, 201);
      }
      case 'maintenance.schedules.update': {
        const rowId = requiredString(body.scheduleId, 'scheduleId', 36);
        await getOwned(tables, config.schedules, rowId, userId);
        const source = body.data && typeof body.data === 'object' ? body.data : {};
        const patch = {};
        for (const key of ['component', 'maintenance_type', 'priority', 'status', 'assigned_to', 'notes']) {
          if (Object.prototype.hasOwnProperty.call(source, key)) patch[key] = source[key];
        }
        if (source.scheduled_date) {
          const date = new Date(source.scheduled_date);
          if (!Number.isFinite(date.getTime())) throw fail('Invalid scheduled date');
          patch.scheduled_date = date.toISOString();
        }
        if (source.estimated_duration_hours !== undefined) {
          const duration = Number(source.estimated_duration_hours);
          if (!Number.isFinite(duration) || duration <= 0 || duration > 720) throw fail('Invalid maintenance duration');
          patch.estimated_duration_hours = duration;
        }
        if (patch.priority && !['low', 'medium', 'high'].includes(patch.priority)) throw fail('Invalid priority');
        if (patch.status && !['scheduled', 'in_progress', 'completed', 'cancelled'].includes(patch.status)) throw fail('Invalid schedule status');
        const row = await tables.updateRow({ databaseId: config.databaseId, tableId: config.schedules, rowId, data: patch });
        return res.json({ ok: true, schedule: row });
      }
      case 'maintenance.schedules.delete': {
        const rowId = requiredString(body.scheduleId, 'scheduleId', 36);
        await getOwned(tables, config.schedules, rowId, userId);
        await tables.deleteRow({ databaseId: config.databaseId, tableId: config.schedules, rowId });
        return res.json({ ok: true, deleted: rowId });
      }
      case 'predictions.history.list': {
        const result = await listOwned(tables, config.predictions, userId, body.rigId, 'timestamp');
        return res.json({ ok: true, ...result });
      }
      case 'predictions.rul':
        return res.json({
          ok: false,
          code: 'model_not_deployed',
          message: 'No validated RUL model artifact is registered. No synthetic LSTM/Transformer prediction was generated.',
        }, 409);
      case 'reporting.performance':
      case 'reporting.trends': {
        const rigId = requiredString(body.rigId, 'rigId', 64);
        const startTime = body.startTime ? new Date(body.startTime).toISOString() : undefined;
        const endTime = body.endTime ? new Date(body.endTime).toISOString() : undefined;
        if (startTime && endTime && Date.parse(startTime) > Date.parse(endTime)) throw fail('Invalid time range');
        const rows = await telemetryRows(tables, rigId, startTime, endTime);
        if (!rows.length) return res.json({ ok: false, code: 'no_telemetry' }, 404);
        if (body.action === 'reporting.performance') {
          const payload = {
            sample_count: rows.length,
            summary: { key_insights: [`${rigId}: report computed from ${rows.length} stored telemetry samples.`] },
            statistics: {
              rop_stats: summary(values(rows, 'rop')),
              wob_stats: summary(values(rows, 'wob')),
              rpm_stats: summary(values(rows, 'rpm')),
              torque_stats: summary(values(rows, 'torque')),
              depth_range: summary(values(rows, 'depth')),
            },
            limitations: ['Rig-calibrated efficiency and cost metrics are not calculated until their required inputs are configured.'],
          };
          await saveReport(tables, userId, rigId, 'performance', payload, startTime, endTime);
          return res.json({ success: true, source: 'appwrite_telemetry', report: payload });
        }
        const parameter = requiredString(body.parameter || 'rop', 'parameter', 32);
        if (!['rop', 'wob', 'rpm', 'torque', 'depth', 'mud_pressure', 'pump_pressure'].includes(parameter)) throw fail('Unsupported trend parameter');
        const kind = ['hour', 'day', 'week'].includes(body.timeBucket) ? body.timeBucket : 'hour';
        const grouped = new Map();
        for (const row of rows) {
          const key = bucket(row.timestamp, kind);
          if (!grouped.has(key)) grouped.set(key, []);
          const value = Number(row[parameter]);
          if (Number.isFinite(value)) grouped.get(key).push(value);
        }
        const trendData = [...grouped.entries()].map(([timestamp, numbers]) => ({ timestamp, ...summary(numbers) }));
        const first = trendData[0]?.average;
        const last = trendData[trendData.length - 1]?.average;
        const change = first && Number.isFinite(last) ? ((last - first) / Math.abs(first)) * 100 : 0;
        const payload = {
          trend_summary: { direction: change > 1 ? 'increasing' : change < -1 ? 'decreasing' : 'stable', change_percent: change },
          trend_data: trendData,
          parameter,
          time_bucket: kind,
          sample_count: rows.length,
        };
        await saveReport(tables, userId, rigId, 'trends', payload, startTime, endTime);
        return res.json({ success: true, source: 'appwrite_telemetry', report: payload });
      }
      case 'reporting.safety': {
        const result = await listOwned(tables, config.alerts, userId, body.rigId, 'created_at');
        const alerts = result.rows;
        const severityCounts = { critical: 0, high: 0, medium: 0, low: 0 };
        for (const alert of alerts) if (Object.prototype.hasOwnProperty.call(severityCounts, alert.severity)) severityCounts[alert.severity] += 1;
        const active = alerts.filter((alert) => !alert.resolved);
        const payload = {
          summary: { key_insights: [`${alerts.length} user-scoped maintenance alerts are stored for the selected rig.`] },
          current_status: {
            active_alerts_count: active.length,
            critical_alerts: active.filter((alert) => alert.severity === 'critical').length,
            high_alerts: active.filter((alert) => alert.severity === 'high').length,
            status: active.some((alert) => alert.severity === 'critical') ? 'critical' : active.length ? 'monitoring' : 'no_active_alerts',
          },
          incidents_summary: { alerts_by_severity: severityCounts },
          recent_incidents: alerts.slice(0, 20).map((alert) => ({
            title: alert.alert_type,
            alert_type: alert.alert_type,
            message: alert.message,
            timestamp: alert.created_at,
          })),
          source: 'appwrite_maintenance_alerts',
        };
        await saveReport(tables, userId, body.rigId || 'ALL', 'safety', payload, body.startTime, body.endTime);
        return res.json({ success: true, source: 'appwrite_maintenance_alerts', report: payload });
      }
      case 'reporting.cost':
        return res.json({
          ok: false,
          code: 'cost_inputs_not_configured',
          message: 'Cost reports need approved time, energy, materials and AFE inputs. No mock financial values are returned.',
        }, 409);
      case 'mlops.models.list': {
        const result = await listOwned(tables, config.models, userId, undefined, 'created_at');
        return res.json({ ok: true, ...result });
      }
      case 'mlops.models.register': {
        const modelName = requiredString(body.model_name, 'model_name', 100);
        const version = requiredString(body.model_version, 'model_version', 32);
        const modelType = requiredString(body.model_type, 'model_type', 32);
        const stage = body.stage || 'candidate';
        if (!['candidate', 'staging', 'production', 'archived'].includes(stage)) throw fail('Invalid model stage');
        const metrics = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
        const artifactId = optionalText(body.artifact_file_id, 36);
        if (stage === 'production' && (!artifactId || metrics.validation_passed !== true)) {
          return res.json({ ok: false, code: 'production_gate_failed' }, 409);
        }
        const row = await tables.createRow({
          databaseId: config.databaseId, tableId: config.models, rowId: ID.unique(),
          data: {
            owner_user_id: userId, model_name: modelName, model_version: version, model_type: modelType,
            stage, created_at: new Date().toISOString(), created_by: userId,
            ...(artifactId ? { artifact_file_id: artifactId } : {}),
            metrics: JSON.stringify(metrics),
            parameters: JSON.stringify(body.parameters && typeof body.parameters === 'object' ? body.parameters : {}),
          },
        });
        return res.json({ ok: true, model: row }, 201);
      }
      case 'mlops.models.promote': {
        const rowId = requiredString(body.modelId, 'modelId', 36);
        const model = await getOwned(tables, config.models, rowId, userId);
        const stage = requiredString(body.stage, 'stage', 24);
        if (!['candidate', 'staging', 'production', 'archived'].includes(stage)) throw fail('Invalid model stage');
        const metrics = jsonValue(model.metrics, {});
        if (stage === 'production' && (!model.artifact_file_id || metrics.validation_passed !== true)) {
          return res.json({ ok: false, code: 'production_gate_failed' }, 409);
        }
        const updated = await tables.updateRow({ databaseId: config.databaseId, tableId: config.models, rowId, data: { stage } });
        return res.json({ ok: true, model: updated });
      }
      case 'mlops.runs.list': {
        const result = await listOwned(tables, config.runs, userId, undefined, 'started_at');
        return res.json({ ok: true, ...result });
      }
      case 'mlops.training.request': {
        const modelName = requiredString(body.model_name, 'model_name', 100);
        const experiment = requiredString(body.experiment_name || 'i-drill-training', 'experiment_name', 100);
        const row = await tables.createRow({
          databaseId: config.databaseId, tableId: config.runs, rowId: ID.unique(),
          data: {
            owner_user_id: userId, model_name: modelName, experiment_name: experiment,
            status: 'blocked_no_runtime', started_at: new Date().toISOString(),
            parameters: JSON.stringify(body.parameters && typeof body.parameters === 'object' ? body.parameters : {}),
            metrics: JSON.stringify({}),
            error: 'No approved persistent ML training runtime is configured. No training was started.',
          },
        });
        return res.json({ ok: false, code: 'training_runtime_unavailable', run: row }, 409);
      }
      default:
        return res.json({ ok: false, code: 'unknown_domain_action' }, 400);
    }
  } catch (cause) {
    const status = Number(cause?.status) || 500;
    if (status >= 500) error(cause);
    else log(`Domain action rejected: ${cause.message}`);
    return res.json({ ok: false, code: cause?.code || 'request_failed', message: cause?.message || 'Request failed' }, status);
  }
}

module.exports = { handleDomainAction };
