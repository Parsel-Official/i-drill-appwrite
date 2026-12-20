import json
import math
import os
import tempfile
import uuid
from datetime import datetime, timedelta, timezone

import joblib
import numpy as np
import requests
from sklearn.ensemble import IsolationForest

FEATURES = [
    "depth", "wob", "rpm", "torque", "rop", "mud_flow", "mud_pressure",
    "mud_temperature", "bit_temperature", "motor_temperature", "pump_pressure",
    "annulus_pressure", "standpipe_pressure", "casing_pressure", "flow_in",
    "flow_out", "hook_load", "block_position",
]


def api_context():
    endpoint = os.environ["APPWRITE_FUNCTION_API_ENDPOINT"].rstrip("/")
    project_id = os.environ["APPWRITE_FUNCTION_PROJECT_ID"]
    api_key = os.environ.get("APPWRITE_FUNCTION_API_KEY")
    if not api_key:
        raise RuntimeError("Appwrite Function API key is missing.")
    return endpoint, project_id, api_key


def api_request(method, path, params=None, json_body=None, files=None, data=None):
    endpoint, project_id, api_key = api_context()
    headers = {"X-Appwrite-Project": project_id, "X-Appwrite-Key": api_key}
    response = requests.request(
        method,
        endpoint + path,
        headers=headers,
        params=params,
        json=json_body,
        files=files,
        data=data,
        timeout=180,
    )
    if not response.ok:
        raise RuntimeError(f"Appwrite API {response.status_code}: {response.text[:1000]}")
    if response.status_code == 204 or not response.content:
        return {}
    return response.json()


def table_path(database_id, table_id, row_id=None):
    path = f"/tablesdb/{database_id}/tables/{table_id}/rows"
    return path if row_id is None else path + "/" + row_id


def query(method, attribute, values):
    return json.dumps({"method": method, "attribute": attribute, "values": values})


def list_rows(database_id, table_id, queries, limit=1000):
    params = [("queries[]", item) for item in queries]
    params.append(("limit", str(limit)))
    return api_request("GET", table_path(database_id, table_id), params=params)


def create_row(database_id, table_id, data):
    return api_request(
        "POST",
        table_path(database_id, table_id),
        json_body={"rowId": uuid.uuid4().hex[:24], "data": data, "permissions": []},
    )


def update_row(database_id, table_id, row_id, data):
    return api_request(
        "PATCH",
        table_path(database_id, table_id, row_id),
        json_body={"data": data},
    )


def telemetry_payload(row):
    raw = row.get("payload")
    if isinstance(raw, str):
        try:
            payload = json.loads(raw)
        except Exception:
            return None
    elif isinstance(raw, dict):
        payload = raw
    else:
        return None
    payload["timestamp"] = row.get("timestamp") or payload.get("timestamp")
    return payload


def get_samples(database_id, telemetry_table, rig_id, limit=2000, newest_first=False):
    queries = [query("equal", "rig_id", [rig_id])]
    queries.append(json.dumps({"method": "orderDesc" if newest_first else "orderAsc", "attribute": "timestamp"}))
    result = list_rows(database_id, telemetry_table, queries, limit=limit)
    return [item for item in (telemetry_payload(row) for row in result.get("rows", [])) if item]


def feature_matrix(samples, feature_names):
    matrix = []
    for sample in samples:
        row = []
        valid = True
        for feature in feature_names:
            try:
                value = float(sample.get(feature))
                if not math.isfinite(value):
                    valid = False
                    break
                row.append(value)
            except (TypeError, ValueError):
                valid = False
                break
        if valid:
            matrix.append(row)
    return np.asarray(matrix, dtype=np.float64)


def upload_model(bucket_id, file_path, file_id):
    with open(file_path, "rb") as artifact:
        return api_request(
            "POST",
            f"/storage/buckets/{bucket_id}/files",
            data={"fileId": file_id, "permissions": "[]"},
            files={"file": (f"{file_id}.joblib", artifact, "application/octet-stream")},
        )


def train_anomaly(payload, context):
    owner_id = payload.get("ownerUserId")
    run_id = payload.get("runId")
    rig_id = payload.get("rigId")
    if not owner_id or not run_id or not rig_id:
        raise ValueError("Training request requires ownerUserId, runId and rigId.")

    database_id = os.environ["APPWRITE_DATABASE_ID"]
    telemetry_table = os.environ["APPWRITE_TELEMETRY_TABLE_ID"]
    models_table = os.environ["APPWRITE_MODEL_REGISTRY_TABLE_ID"]
    runs_table = os.environ["APPWRITE_MODEL_RUNS_TABLE_ID"]
    bucket_id = os.environ["APPWRITE_BUCKET_ID"]

    try:
        samples = get_samples(database_id, telemetry_table, rig_id, limit=2000)
        matrix = feature_matrix(samples, FEATURES)
        if matrix.shape[0] < 50:
            raise ValueError(f"Insufficient telemetry: {matrix.shape[0]} valid samples; at least 50 are required.")

        model = IsolationForest(
            n_estimators=100,
            contamination=0.05,
            random_state=42,
            n_jobs=1,
        )
        model.fit(matrix)
        labels = model.predict(matrix)
        scores = model.decision_function(matrix)
        anomaly_count = int(np.sum(labels == -1))

        metadata = {
            "model": model,
            "features": FEATURES,
            "trained_at": datetime.now(timezone.utc).isoformat(),
            "rig_id": rig_id,
            "sample_count": int(matrix.shape[0]),
            "dataset_source": "simulated_appwrite_telemetry",
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            artifact_path = os.path.join(temp_dir, "i-drill-isolation-forest.joblib")
            joblib.dump(metadata, artifact_path)
            file_id = uuid.uuid4().hex[:24]
            upload_model(bucket_id, artifact_path, file_id)

        metrics = {
            "sample_count": int(matrix.shape[0]),
            "feature_count": int(matrix.shape[1]),
            "anomaly_count": anomaly_count,
            "anomaly_rate": float(anomaly_count / matrix.shape[0]),
            "decision_score_mean": float(np.mean(scores)),
            "decision_score_std": float(np.std(scores)),
            "dataset_source": "simulated_appwrite_telemetry",
            "validation_passed": False,
            "validation_note": "Simulation-only training run; not approved for production or real-rig control.",
        }
        now = datetime.now(timezone.utc).isoformat()
        create_row(database_id, models_table, {
            "owner_user_id": owner_id,
            "model_name": "i-drill-anomaly",
            "model_version": "0.1.0",
            "model_type": "isolation_forest",
            "stage": "candidate",
            "artifact_file_id": file_id,
            "metrics": json.dumps(metrics),
            "parameters": json.dumps({"n_estimators": 100, "contamination": 0.05, "random_state": 42}),
            "created_at": now,
            "created_by": owner_id,
        })
        update_row(database_id, runs_table, run_id, {
            "status": "completed",
            "completed_at": now,
            "artifact_file_id": file_id,
            "metrics": json.dumps(metrics),
            "error": "",
        })
        context.log(f"Trained simulation-only IsolationForest from {matrix.shape[0]} telemetry samples; artifact {file_id}.")
        return {"ok": True, "status": "completed", "model_file_id": file_id, "metrics": metrics}
    except Exception as exc:
        try:
            update_row(database_id, runs_table, run_id, {
                "status": "failed",
                "completed_at": datetime.now(timezone.utc).isoformat(),
                "error": str(exc)[:4000],
            })
        except Exception as update_error:
            context.error(f"Could not update failed training run: {update_error}")
        raise


def infer_anomaly(payload, context):
    owner_id = payload.get("ownerUserId")
    rig_id = payload.get("rigId")
    file_id = payload.get("modelFileId")
    if not owner_id or not rig_id or not file_id:
        raise ValueError("Inference request requires ownerUserId, rigId and modelFileId.")

    database_id = os.environ["APPWRITE_DATABASE_ID"]
    telemetry_table = os.environ["APPWRITE_TELEMETRY_TABLE_ID"]
    bucket_id = os.environ["APPWRITE_BUCKET_ID"]
    endpoint, _, _ = api_context()

    response = api_request(
        "GET",
        f"/storage/buckets/{bucket_id}/files/{file_id}/download",
    )
    # Storage downloads are binary, so fetch directly with the same scoped execution key.
    _, project_id, api_key = api_context()
    download = requests.get(
        f"{endpoint}/storage/buckets/{bucket_id}/files/{file_id}/download",
        headers={"X-Appwrite-Project": project_id, "X-Appwrite-Key": api_key},
        timeout=120,
    )
    if not download.ok:
        raise RuntimeError(f"Model download failed: {download.status_code} {download.text[:500]}")

    with tempfile.NamedTemporaryFile(suffix=".joblib") as temp_file:
        temp_file.write(download.content)
        temp_file.flush()
        metadata = joblib.load(temp_file.name)

    samples = get_samples(database_id, telemetry_table, rig_id, limit=1, newest_first=True)
    if not samples:
        raise ValueError("No telemetry sample is available for this rig.")
    features = metadata["features"]
    matrix = feature_matrix(samples, features)
    if matrix.shape[0] != 1:
        raise ValueError("Latest telemetry sample is missing required model features.")

    model = metadata["model"]
    label = int(model.predict(matrix)[0])
    score = float(model.decision_function(matrix)[0])
    return {
        "ok": True,
        "rig_id": rig_id,
        "model_type": "isolation_forest",
        "model_version": "0.1.0",
        "is_anomaly": label == -1,
        "decision_score": score,
        "sample_timestamp": samples[0].get("timestamp"),
        "dataset_source": metadata.get("dataset_source", "unknown"),
        "production_eligible": False,
        "message": "Simulation-only anomaly signal. Do not use as a real-rig safety interlock or control command.",
    }


def retention_cleanup(context):
    database_id = os.environ["APPWRITE_DATABASE_ID"]
    telemetry_table = os.environ["APPWRITE_TELEMETRY_TABLE_ID"]
    retention_days = int(os.environ.get("TELEMETRY_RETENTION_DAYS", "7"))
    if retention_days < 1 or retention_days > 365:
        raise ValueError("TELEMETRY_RETENTION_DAYS must be between 1 and 365.")

    cutoff = (datetime.now(timezone.utc) - timedelta(days=retention_days)).isoformat()
    expired_query = query("lessThan", "timestamp", [cutoff])
    result = list_rows(database_id, telemetry_table, [expired_query], limit=1)
    matched = int(result.get("total", 0))
    if matched:
        api_request(
            "DELETE",
            table_path(database_id, telemetry_table),
            params=[("queries[]", expired_query)],
        )
    context.log(f"Retention completed: removed {matched} telemetry rows older than {retention_days} days.")
    return {"ok": True, "retentionDays": retention_days, "cutoff": cutoff, "matched": matched, "deleted": matched}


def main(context):
    payload = getattr(context.req, "body_json", None)
    if not isinstance(payload, dict):
        raw = getattr(context.req, "body", "") or ""
        try:
            payload = json.loads(raw) if isinstance(raw, str) and raw else {}
        except Exception:
            payload = {}

    action = payload.get("action", "retention_cleanup")
    try:
        if action == "retention_cleanup":
            return context.res.json(retention_cleanup(context))
        if action == "train_anomaly":
            return context.res.json(train_anomaly(payload, context))
        if action == "infer_anomaly":
            return context.res.json(infer_anomaly(payload, context))
        return context.res.json({"ok": False, "code": "unknown_action"}, 400)
    except Exception as exc:
        context.error(str(exc))
        return context.res.json({"ok": False, "code": "ml_runtime_failed", "message": str(exc)[:1000]}, 500)
