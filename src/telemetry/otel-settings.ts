const ENDPOINT_VARIABLES = [
  "OTEL_EXPORTER_OTLP_ENDPOINT",
  "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
  "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
  "OTEL_EXPORTER_OTLP_LOGS_ENDPOINT",
] as const;

/**
 * OpenTelemetry is off unless an OTLP endpoint is configured through the standard `OTEL_*`
 * variables, and `OTEL_SDK_DISABLED=true` always wins. Local development therefore exports nothing.
 */
export function isTelemetryEnabled(env: NodeJS.ProcessEnv): boolean {
  if (env.OTEL_SDK_DISABLED?.trim().toLowerCase() === "true") {
    return false;
  }
  return ENDPOINT_VARIABLES.some((name) => (env[name]?.trim().length ?? 0) > 0);
}
