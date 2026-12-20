import test from "node:test";
import assert from "node:assert/strict";
import { ModelMetadataRegistry, validateModelMetadata } from "../src/model-registry.js";

const validModel = () => ({
  modelId: "demo-classifier-001",
  name: "Example Signal Classifier",
  version: "0.1.0",
  algorithm: "Logistic regression",
  intendedUse: "Educational evaluation of a synthetic sample dataset",
  datasetDescription: "Small synthetic dataset generated for this sandbox",
  datasetSource: "Synthetic fixtures; not collected from equipment",
  limitations: "Demonstration only; not validated for real-world decisions",
  createdAt: "2026-12-20T00:00:00.000Z",
  status: "draft",
  metrics: { accuracy: 0.91, f1: 0.88 }
});

test("accepts complete model metadata", () => {
  assert.equal(validateModelMetadata(validModel()).valid, true);
});

test("rejects missing required metadata", () => {
  const model = validModel();
  delete model.datasetDescription;
  const result = validateModelMetadata(model);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.startsWith("datasetDescription")));
});

test("rejects invalid status and non-numeric metrics", () => {
  const model = validModel();
  model.status = "production";
  model.metrics.accuracy = "high";
  const result = validateModelMetadata(model);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes("status")));
  assert.ok(result.errors.some((error) => error.includes("metric")));
});

test("registers and retrieves immutable metadata", () => {
  const registry = new ModelMetadataRegistry();
  const stored = registry.register(validModel());
  assert.equal(registry.get(stored.modelId).name, "Example Signal Classifier");
  assert.equal(Object.isFrozen(stored), true);
  assert.equal(Object.isFrozen(stored.metrics), true);
});

test("rejects duplicate model IDs", () => {
  const registry = new ModelMetadataRegistry();
  registry.register(validModel());
  assert.throws(() => registry.register(validModel()), /already exists/);
});

test("filters metadata by lifecycle status", () => {
  const registry = new ModelMetadataRegistry();
  registry.register(validModel());
  const evaluated = { ...validModel(), modelId: "demo-classifier-002", status: "evaluated" };
  registry.register(evaluated);
  assert.equal(registry.list({ status: "evaluated" }).length, 1);
  assert.equal(registry.list().length, 2);
});
