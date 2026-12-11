"""Shared port declarations for built-in classification blocks."""

TABULAR = {"modality": "tabular"}
TABULAR_NUMERIC = {**TABULAR, "features": ["numeric"]}
BINARY_DATASET = {**TABULAR_NUMERIC, "task": "binary_classification", "hasTarget": True}
BINARY_PROBABILITIES = {"task": "binary_classification", "probabilities": True}
