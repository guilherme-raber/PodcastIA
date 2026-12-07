import { describe, expect, it } from "vitest";
import { readSse, type SseMessage } from "../../src/server/providers/streams.ts";

function bodyOf(chunks: readonly (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      controller.close();
    },
  });
}

async function collect(chunks: readonly (string | Uint8Array)[]): Promise<SseMessage[]> {
  const out: SseMessage[] = [];
  for await (const message of readSse(bodyOf(chunks))) out.push(message);
  return out;
}

describe("readSse", () => {
  it("separa eventos quando o CRLF chega dividido entre dois blocos", async () => {
    const messages = await collect(['data: {"a":1}\r\n\r', '\ndata: {"b":2}\r\n\r\n']);
    expect(messages.map((m) => m.data)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it("aceita CR sozinho como fim de linha", async () => {
    const messages = await collect(["event: x\rdata: 1\r\rdata: 2\r\r"]);
    expect(messages).toEqual([
      { event: "x", data: "1" },
      { event: null, data: "2" },
    ]);
  });

  it("lê o último evento sem quebra de linha final e um CR retido no fim do corpo", async () => {
    expect((await collect(["data: 1\n\ndata: 2"])).map((m) => m.data)).toEqual(["1", "2"]);
    expect((await collect(["data: 1\r"])).map((m) => m.data)).toEqual(["1"]);
  });

  it("junta caracteres multibyte divididos entre blocos", async () => {
    const bytes = new TextEncoder().encode("data: ação\n\n");
    const cut = bytes.indexOf(0xa7); // meio do "ç"
    const messages = await collect([bytes.slice(0, cut), bytes.slice(cut)]);
    expect(messages.map((m) => m.data)).toEqual(["ação"]);
  });
});
