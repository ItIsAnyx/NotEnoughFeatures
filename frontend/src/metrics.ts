export const metricGroups = {
  metrics: ['Accuracy', 'Precision', 'Recall', 'F1', 'ROC-AUC'],
  regressionMetrics: ['MAE', 'MSE', 'RMSE', 'R²', 'MAPE'],
  clusterMetrics: ['Silhouette', 'Davies–Bouldin', 'Calinski–Harabasz'],
} as const;

export type MetricKind = keyof typeof metricGroups;
export const metricKinds = Object.keys(metricGroups) as MetricKind[];
export function isMetric(kind: string): kind is MetricKind {
  return Object.hasOwn(metricGroups, kind);
}
