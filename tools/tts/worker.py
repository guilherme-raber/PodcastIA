"""Processo local de síntese de voz do PodcastIA (PoC-2).

Protocolo: uma requisição JSON por linha na entrada padrão, uma resposta JSON por linha na saída.
  requisição: {"id": str, "engine": "piper"|"kokoro", "voice": str, "text": str, "speed": float, "out": caminho.wav}
  resposta:   {"id", "ok": true, "sampleRate", "samples", "durationMs", "synthMs"}
              {"id", "ok": false, "error": str}
Mensagem inicial: {"ready": true, "engines": [...]} depois de carregar as bibliotecas.

Totalmente local: nenhum acesso à rede. Os modelos são lidos de --voices-dir:
  piper/pt_BR-<voz>-medium.onnx (+ .onnx.json)   kokoro/kokoro-v1.0.onnx + kokoro/voices-v1.0.bin
Os motores rodam como processo separado do PodcastIA (o motor do Piper é GPL-3.0).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import wave

import numpy as np

KOKORO_LANG = "pt-br"
MAX_TEXT = 2000


class Engines:
    def __init__(self, voices_dir: str) -> None:
        self.voices_dir = voices_dir
        self._piper: dict[str, object] = {}
        self._kokoro = None

    def piper(self, voice: str):
        if voice not in self._piper:
            from piper_tts import PiperVoice  # import tardio: só carrega o que for usado

            path = os.path.join(self.voices_dir, "piper", f"pt_BR-{voice}-medium.onnx")
            if not os.path.isfile(path):
                raise ValueError(f"voz Piper não instalada: {voice}")
            self._piper[voice] = PiperVoice.load(path)
        return self._piper[voice]

    def kokoro(self):
        if self._kokoro is None:
            from kokoro_onnx import Kokoro

            base = os.path.join(self.voices_dir, "kokoro")
            self._kokoro = Kokoro(os.path.join(base, "kokoro-v1.0.onnx"), os.path.join(base, "voices-v1.0.bin"))
        return self._kokoro

    def synthesize(self, engine: str, voice: str, text: str, speed: float) -> tuple[np.ndarray, int]:
        if engine == "piper":
            from piper_tts import SynthesisConfig

            v = self.piper(voice)
            config = SynthesisConfig(length_scale=1.0 / speed)
            chunks = list(v.synthesize(text, syn_config=config))
            if not chunks:
                return np.zeros(0, dtype=np.float32), v.config.sample_rate
            # Frases separadas pelo próprio Piper ganham uma pausa curta, como na fala natural.
            rate = chunks[0].sample_rate
            gap = np.zeros(int(rate * 0.18), dtype=np.float32)
            parts: list[np.ndarray] = []
            for i, c in enumerate(chunks):
                if i:
                    parts.append(gap)
                parts.append(c.audio_float_array.astype(np.float32))
            return np.concatenate(parts), rate
        if engine == "kokoro":
            k = self.kokoro()
            if voice not in k.get_voices():
                raise ValueError(f"voz Kokoro desconhecida: {voice}")
            audio, rate = k.create(text, voice=voice, speed=speed, lang=KOKORO_LANG)
            return np.asarray(audio, dtype=np.float32), int(rate)
        raise ValueError(f"motor desconhecido: {engine}")


TARGET_RMS_DB = -20.0
PEAK_LIMIT = 0.95


def normalize(audio: np.ndarray, rate: int) -> np.ndarray:
    """Nível uniforme entre motores e vozes: RMS dos trechos com voz em -20 dBFS, pico <= 0,95."""
    if audio.size == 0:
        return audio
    frame = max(1, int(rate * 0.02))
    usable = audio[: audio.size // frame * frame]
    if usable.size == 0:
        return audio
    rms = np.sqrt((usable.reshape(-1, frame) ** 2).mean(axis=1))
    voiced = rms[rms > 0.01]
    if voiced.size == 0:
        return audio
    current = float(np.sqrt((voiced**2).mean()))
    gain = 10 ** (TARGET_RMS_DB / 20) / current
    peak = float(np.abs(audio).max()) * gain
    if peak > PEAK_LIMIT:
        gain *= PEAK_LIMIT / peak
    return (audio * gain).astype(np.float32)


def write_wav(path: str, audio: np.ndarray, rate: int) -> None:
    pcm = np.clip(audio, -1.0, 1.0)
    pcm = np.where(pcm < 0, pcm * 32768.0, pcm * 32767.0).round().astype("<i2")
    tmp = f"{path}.tmp"
    with wave.open(tmp, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    os.replace(tmp, path)


def handle(engines: Engines, request: dict) -> dict:
    rid = request.get("id")
    try:
        engine = str(request["engine"])
        voice = str(request["voice"])
        text = str(request["text"]).strip()[:MAX_TEXT]
        speed = float(request.get("speed", 1.0))
        out = str(request["out"])
        if not (0.5 <= speed <= 2.0):
            raise ValueError("velocidade fora de 0,5–2,0")
        if not text:
            raise ValueError("texto vazio")
        started = time.perf_counter()
        audio, rate = engines.synthesize(engine, voice, text, speed)
        audio = normalize(audio, rate)
        synth_ms = (time.perf_counter() - started) * 1000
        write_wav(out, audio, rate)
        return {
            "id": rid,
            "ok": True,
            "sampleRate": rate,
            "samples": int(audio.shape[0]),
            "durationMs": audio.shape[0] / rate * 1000,
            "synthMs": synth_ms,
        }
    except Exception as error:  # noqa: BLE001 — toda falha volta como resposta, o processo continua
        return {"id": rid, "ok": False, "error": f"{type(error).__name__}: {error}"[:500]}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voices-dir", required=True)
    parser.add_argument("--preload", default="", help="ex.: piper:faber,kokoro:pf_dora")
    args = parser.parse_args()
    engines = Engines(args.voices_dir)
    for item in filter(None, args.preload.split(",")):
        engine, _, voice = item.partition(":")
        engines.synthesize(engine, voice, "Olá.", 1.0)  # aquece o modelo
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    print(json.dumps({"ready": True, "engines": ["piper", "kokoro"]}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            print(json.dumps({"id": None, "ok": False, "error": "JSON inválido"}), flush=True)
            continue
        print(json.dumps(handle(engines, request), ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
