// Live tok/s + prefill tok/s + TTFT status bar indicator for Pi.
// Uses exact llama.cpp stream `timings` (predicted_per_second / prompt_per_second)
// when available, with a live streaming estimate while tokens arrive and a clean
// usage.output / decode-time fallback for cloud providers.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type LlamaTimings = {
  prompt_n?: number;
  prompt_ms?: number;
  prompt_per_second?: number;
  predicted_n?: number;
  predicted_ms?: number;
  predicted_per_second?: number;
};

export default function (pi: ExtensionAPI) {
  let reqStartMs = 0;
  let firstTokenMs = 0;
  let approxChars = 0;
  let lastRenderMs = 0;
  let latestTimings: LlamaTimings | undefined;

  pi.on("before_provider_request", (_event, ctx) => {
    reqStartMs = performance.now();
    firstTokenMs = 0;
    approxChars = 0;
    lastRenderMs = 0;
    latestTimings = undefined;
    ctx.ui.setStatus("tps", "⏳ prefill…");
  });

  pi.on("provider_stream_event", (event) => {
    const data = event.data as Record<string, unknown> | undefined;
    if (data && typeof data === "object" && data.timings && typeof data.timings === "object") {
      latestTimings = data.timings as LlamaTimings;
    }
  });

  pi.on("message_update", (event, ctx) => {
    const now = performance.now();
    if (!firstTokenMs) {
      firstTokenMs = now;
    }
    const ev = event.assistantMessageEvent as { delta?: string } | undefined;
    if (ev && typeof ev.delta === "string") {
      approxChars += ev.delta.length;
    }
    if (now - lastRenderMs < 200) return;
    lastRenderMs = now;

    const decodeSec = (now - firstTokenMs) / 1000;
    const ttftSec = reqStartMs ? (firstTokenMs - reqStartMs) / 1000 : 0;
    if (decodeSec > 0.15 && approxChars > 0) {
      const estTokPerSec = approxChars / 3.8 / decodeSec;
      ctx.ui.setStatus("tps", `⚡ ~${estTokPerSec.toFixed(1)} tok/s · TTFT ${ttftSec.toFixed(2)}s`);
    } else if (ttftSec > 0) {
      ctx.ui.setStatus("tps", `⚡ streaming · TTFT ${ttftSec.toFixed(2)}s`);
    }
  });

  pi.on("message_end", (event, ctx) => {
    if (event.message.role !== "assistant") return;
    const now = performance.now();

    if (latestTimings?.predicted_per_second && latestTimings.predicted_per_second > 0) {
      const genTps = latestTimings.predicted_per_second.toFixed(1);
      const ppTps = latestTimings.prompt_per_second
        ? ` · pp ${latestTimings.prompt_per_second.toFixed(0)} tok/s`
        : "";
      const ttft =
        reqStartMs && firstTokenMs ? ` · TTFT ${((firstTokenMs - reqStartMs) / 1000).toFixed(2)}s` : "";
      ctx.ui.setStatus("tps", `⚡ ${genTps} tok/s${ppTps}${ttft}`);
      return;
    }

    const outTokens = event.message.usage?.output ?? 0;
    const startMs = firstTokenMs || reqStartMs;
    const decodeSec = startMs ? (now - startMs) / 1000 : 0;
    if (outTokens > 0 && decodeSec > 0.05) {
      const tps = (outTokens / decodeSec).toFixed(1);
      const ttft =
        reqStartMs && firstTokenMs ? ` · TTFT ${((firstTokenMs - reqStartMs) / 1000).toFixed(2)}s` : "";
      ctx.ui.setStatus("tps", `⚡ ${tps} tok/s (${outTokens} tok)${ttft}`);
    } else {
      ctx.ui.setStatus("tps", undefined);
    }
  });
}
