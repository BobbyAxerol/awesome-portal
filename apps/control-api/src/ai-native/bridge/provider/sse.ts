/** Bounded SSE framing; split UTF-8 and CRLF boundaries are handled incrementally. */
export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", event = "", data: string[] = [], frameBytes = 0, total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        pending += decoder.decode();
        if (pending || data.length) throw new Error("Incomplete SSE frame.");
        return;
      }
      total += next.value.byteLength;
      if (total > 4 * 1024 * 1024) throw new Error("Provider stream exceeds its bound.");
      pending += decoder.decode(next.value, { stream: true });
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end).replace(/\r$/, "");
        pending = pending.slice(end + 1);
        frameBytes += Buffer.byteLength(line);
        if (frameBytes > 262144) throw new Error("Provider frame exceeds its bound.");
        if (!line) {
          if (data.length) yield { event, data: data.join("\n") };
          event = ""; data = []; frameBytes = 0;
        } else if (!line.startsWith(":")) {
          const colon = line.indexOf(":");
          const key = colon < 0 ? line : line.slice(0, colon);
          const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
          if (key === "event") event = value;
          if (key === "data") data.push(value);
        }
      }
      if (Buffer.byteLength(pending) > 262144) throw new Error("Provider line exceeds its bound.");
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
