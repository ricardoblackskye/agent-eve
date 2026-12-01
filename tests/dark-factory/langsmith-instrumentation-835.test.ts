/**
 * #835 - the LangSmith destination, and the one property that must hold.
 *
 * A tracing misconfiguration must not become a run failure: with no key the destination declares NOTHING, so
 * tracing is off and a run behaves exactly as it does today. That is acceptance criterion 4, and it is the
 * reason this file asserts the DECLARATION rather than the exporter's behaviour - what matters is that an
 * unconfigured environment is a genuine no-op rather than a throw at import.
 *
 * The configured case drives the real Eve processor into an in-memory
 * exporter. No network is touched and no credential is real.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { disableInstrumentation } from "eve/instrumentation";
import type { OtelIntegration } from "eve/instrumentation/otel";

import { isContentAttribute, stripSpanContent } from "../../agent/lib/instrumentation/span-content";

/** Load the destination with LANGSMITH_API_KEY set exactly as given (undefined = absent). */
async function load(key: string | undefined): Promise<unknown> {
  vi.resetModules();
  if (key === undefined) delete process.env.LANGSMITH_API_KEY;
  else process.env.LANGSMITH_API_KEY = key;
  const mod = await import("../../agent/instrumentation/langsmith");
  return mod.default;
}

afterEach(() => {
  delete process.env.LANGSMITH_API_KEY;
  vi.resetModules();
});

const { exported } = vi.hoisted(() => ({ exported: vi.fn() }));
vi.mock("langsmith/experimental/otel/exporter", () => ({
  LangSmithOTLPTraceExporter: class {
    constructor(private readonly options: { transformExportedSpan: (span: unknown) => unknown }) {}
    export(spans: unknown[], done: (result: { code: number }) => void) {
      for (const span of spans) exported(this.options.transformExportedSpan(span));
      done({ code: 0 });
    }
    async shutdown() {}
  },
}));

describe("#835 the LangSmith destination", () => {
  it("declares a destination when a key is configured", async () => {
    const destination = await load("lsv2_pt_" + "0".repeat(24));
    expect((destination as OtelIntegration).spanProcessors).toHaveLength(1);
  });

  it("declares NOTHING with no key, so a tracing misconfiguration cannot fail a run", async () => {
    const destination = await load(undefined);
    expect(destination).toEqual(disableInstrumentation());
  });

  it("treats a blank key as unconfigured, not as configured with an empty value", async () => {
    const destination = await load("   ");
    expect(destination).toEqual(disableInstrumentation());
  });

  it("exports metadata without model or tool content", async () => {
    const destination = (await load("test-key")) as OtelIntegration;
    const processor = destination.spanProcessors[0];
    if (!processor || processor === "auto") throw new Error("Expected the authored processor");
    const span = {
      name: "chat model",
      attributes: {
        "gen_ai.input.messages": "private prompt",
        "gen_ai.output.messages": "private reply",
        "gen_ai.tool.call.arguments": "private arguments",
        "ai.usage.promptTokens": 12,
      },
      events: [],
      status: { code: 1 }, // OpenTelemetry OK
      spanContext: () => ({ traceFlags: 1 }),
    };
    processor.onEnd(span as Parameters<typeof processor.onEnd>[0]);
    await processor.forceFlush();
    expect(exported).toHaveBeenCalledOnce();
    expect(exported.mock.calls[0][0].attributes).toEqual({ "ai.usage.promptTokens": 12 });
    await processor.shutdown();
  });
});

describe("#835 what leaves for LangSmith", () => {
  it("drops model content but keeps the metadata a trace is for", () => {
    const span = {
      attributes: {
        "ai.prompt.messages": "[{\"role\":\"user\",\"content\":\"private repo detail\"}]",
        "ai.response.text": "…private completion…",
        "ai.toolCall.args": "{\"file\":\"secret\"}",
        "ai.usage.promptTokens": 12,
        "ai.usage.completionTokens": 3,
        "service.name": "eve",
      },
    };
    const sent = stripSpanContent(span);
    expect(Object.keys(sent.attributes).sort()).toEqual([
      "ai.usage.completionTokens",
      "ai.usage.promptTokens",
      "service.name",
    ]);
    // token usage is the reason a trace is useful for cost and throughput - it must survive the policy
    expect(sent.attributes["ai.usage.promptTokens"]).toBe(12);
  });

  it("recognises the semconv spellings of the same content", () => {
    expect(isContentAttribute("gen_ai.prompt")).toBe(true);
    expect(isContentAttribute("gen_ai.completion")).toBe(true);
    expect(isContentAttribute("input.value")).toBe(true);
    expect(isContentAttribute("ai.usage.promptTokens")).toBe(false);
    expect(isContentAttribute("ai.model.id")).toBe(false);
  });
});
