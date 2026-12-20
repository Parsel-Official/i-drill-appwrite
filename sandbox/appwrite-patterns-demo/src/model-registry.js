const REQUIRED_TEXT_FIELDS = [
  "modelId",
  "name",
  "version",
  "algorithm",
  "intendedUse",
  "datasetDescription",
  "limitations",
  "createdAt"
];

const ALLOWED_STATUSES = new Set(["draft", "evaluated", "archived"]);

export function validateModelMetadata(metadata) {
  const errors = [];

  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return { valid: false, errors: ["metadata must be an object"] };
  }

  for (const field of REQUIRED_TEXT_FIELDS) {
    if (typeof metadata[field] !== "string" || metadata[field].trim() === "") {
      errors.push(field + " must be a non-empty string");
    }
  }

  if (metadata.status !== undefined && !ALLOWED_STATUSES.has(metadata.status)) {
    errors.push("status must be draft, evaluated, or archived");
  }

  if (metadata.metrics !== undefined) {
    if (!metadata.metrics || typeof metadata.metrics !== "object" || Array.isArray(metadata.metrics)) {
      errors.push("metrics must be an object when provided");
    } else {
      for (const [key, value] of Object.entries(metadata.metrics)) {
        if (!key.trim() || typeof value !== "number" || !Number.isFinite(value)) {
          errors.push("each metric must have a non-empty name and finite numeric value");
          break;
        }
      }
    }
  }

  if (metadata.datasetSource !== undefined && typeof metadata.datasetSource !== "string") {
    errors.push("datasetSource must be a string when provided");
  }

  return { valid: errors.length === 0, errors };
}

export class ModelMetadataRegistry {
  #records = new Map();

  register(metadata) {
    const validation = validateModelMetadata(metadata);
    if (!validation.valid) {
      const error = new Error("Invalid model metadata: " + validation.errors.join("; "));
      error.validationErrors = validation.errors;
      throw error;
    }

    if (this.#records.has(metadata.modelId)) {
      throw new Error("modelId already exists: " + metadata.modelId);
    }

    const record = Object.freeze({
      ...metadata,
      status: metadata.status ?? "draft",
      metrics: metadata.metrics ? Object.freeze({ ...metadata.metrics }) : Object.freeze({})
    });

    this.#records.set(record.modelId, record);
    return record;
  }

  get(modelId) {
    return this.#records.get(modelId) ?? null;
  }

  list({ status } = {}) {
    const records = [...this.#records.values()];
    return status ? records.filter((record) => record.status === status) : records;
  }
}
