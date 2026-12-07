// Worker de voz FALSO (mesmo protocolo de tools/tts/worker.py), só para testes: gera um tom
// cuja duração é proporcional ao texto (30 ms por caractere). Texto com "FALHA" devolve erro.
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const RATE = 22050;
function wav(seconds) {
  const n = Math.round(seconds * RATE);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 180 * i) / RATE)), 44 + i * 2);
  return { buf, n };
}
process.stdout.write(`${JSON.stringify({ ready: true, engines: ["piper", "kokoro"] })}\n`);
createInterface({ input: process.stdin }).on("line", (line) => {
  const r = JSON.parse(line);
  if (/FALHA/.test(r.text)) return process.stdout.write(`${JSON.stringify({ id: r.id, ok: false, error: "falha simulada" })}\n`);
  const { buf, n } = wav((r.text.length * 0.03) / r.speed);
  writeFileSync(r.out, buf);
  process.stdout.write(`${JSON.stringify({ id: r.id, ok: true, sampleRate: RATE, samples: n, durationMs: (n / RATE) * 1000, synthMs: 1 })}\n`);
});
