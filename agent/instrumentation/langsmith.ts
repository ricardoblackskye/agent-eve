/**
 * #835 - the LangSmith destination for this agent's traces.
 *
 * Eve 1.x discovers one file per destination in this directory. The authored
 * LangSmith destination is disabled without a key; managed destinations are
 * independent. Only metadata leaves this exporter.
 */
import { disableInstrumentation } from "eve/instrumentation";
import { otelIntegration, type SpanExporter } from "eve/instrumentation/otel";
import { stripSpanContent } from "../lib/instrumentation/span-content";

const configured = (process.env.LANGSMITH_API_KEY ?? "").trim().length > 0;

/**
 * Imported LAZILY, and that is the fail-open property rather than a style choice: the exporter pulls in
 * `@opentelemetry/exporter-trace-otlp-proto`, an unmet peer of langsmith, so a STATIC import makes the whole
 * module fail to load in any environment that has no key - which is every environment that is not deliberately
 * tracing. The failing test for this file's own fail-open case is what caught it.
 *
 * The cast is the duplicate-OpenTelemetry-versions case rather than a behavioural workaround: the exporter
 * extends OTLPTraceExporter from the SDK copy langsmith pins, so it does carry the teardown method at runtime,
 * while eve's bundled types (a different copy of that SDK) do not declare it.
 */
async function langsmithDestination() {
  const { LangSmithOTLPTraceExporter } = await import("langsmith/experimental/otel/exporter");
  const exporter = new LangSmithOTLPTraceExporter({
    transformExportedSpan: (span) => stripSpanContent(span),
  }) as unknown as SpanExporter;
  return otelIntegration({
    traceExporter: exporter,
    exportPolicy: {
      span: () => ({ redact: true, inputs: true, outputs: true }),
    },
  });
}

export default configured ? await langsmithDestination() : disableInstrumentation();
