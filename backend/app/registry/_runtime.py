EXECUTABLE_TYPES = frozenset({
    "nef.dataset.breast_cancer", "nef.dataset.select_target",
    "nef.prepare.outliers", "nef.prepare.deduplicate", "nef.prepare.cast",
    "nef.prepare.missing", "nef.prepare.select_columns", "nef.prepare.one_hot",
    "nef.split.stratified_kfold", "nef.split.holdout",
    "nef.model.logistic_regression", "nef.model.random_forest", "nef.model.knn",
    "nef.training.fit", "nef.training.predict", "nef.training.train_predict",
    "nef.metrics.classification", "nef.metrics.regression", "nef.metrics.clustering",
    "nef.sample.regression_predictions", "nef.sample.cluster_assignments",
    "nef.table", "nef.results", "nef.file.export_csv",
    "nef.ai.ollama", "nef.ai.openai", "nef.ai.system_prompt",
    "nef.ai.chat_completion", "nef.ai.log",
})
