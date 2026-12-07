/** Fila assíncrona: produtores empurram itens; um gerador consome na ordem. */
export class AsyncQueue<T> {
  readonly #items: T[] = [];
  #waiting: ((value: IteratorResult<T>) => void) | null = null;
  #error: unknown = null;
  #closed = false;

  push(item: T): void {
    if (this.#closed) return;
    if (this.#waiting) {
      const resolve = this.#waiting;
      this.#waiting = null;
      resolve({ value: item, done: false });
    } else this.#items.push(item);
  }

  fail(error: unknown): void {
    if (this.#closed) return;
    this.#error = error;
    this.close();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#waiting) {
      const resolve = this.#waiting;
      this.#waiting = null;
      resolve({ value: undefined as T, done: true });
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      if (this.#items.length > 0) {
        yield this.#items.shift() as T;
        continue;
      }
      if (this.#closed) {
        if (this.#error) throw this.#error;
        return;
      }
      const next = await new Promise<IteratorResult<T>>((resolve) => (this.#waiting = resolve));
      if (next.done) {
        if (this.#error) throw this.#error;
        return;
      }
      yield next.value;
    }
  }
}

export interface SseMessage {
  readonly event: string | null;
  readonly data: string;
}

/** Leitor de Server-Sent Events a partir do corpo de uma resposta fetch. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseMessage> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = "";
  // Um "\r" no fim de um bloco pode ser a primeira metade de um "\r\n" que só chega na
  // próxima leitura: ele fica retido até lá. CR sozinho também termina linha (especificação SSE).
  let carry = "";
  const normalize = (text: string) => text.replace(/\r\n?/g, "\n");
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      let chunk = carry + decoder.decode(value, { stream: true });
      carry = chunk.endsWith("\r") ? "\r" : "";
      if (carry) chunk = chunk.slice(0, -1);
      buffer += normalize(chunk);
      let sep = buffer.indexOf("\n\n");
      while (sep !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const message = parseBlock(block);
        if (message) yield message;
        sep = buffer.indexOf("\n\n");
      }
    }
    buffer += normalize(carry + decoder.decode());
    for (const block of buffer.split("\n\n")) {
      const message = parseBlock(block);
      if (message) yield message;
    }
  } finally {
    reader.releaseLock();
  }
}

function parseBlock(block: string): SseMessage | null {
  let event: string | null = null;
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
  }
  return data.length > 0 ? { event, data: data.join("\n") } : null;
}
