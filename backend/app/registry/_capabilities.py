"""Shared port declarations for built-in classification blocks."""

TABULAR_NUMERIC = {"modality": "tabular", "features": ["numeric"]}
BINARY_DATASET = {**TABULAR_NUMERIC, "task": "binary_classification", "hasTarget": True}
BINARY_PROBABILITIES = {"task": "binary_classification", "probabilities": True}
