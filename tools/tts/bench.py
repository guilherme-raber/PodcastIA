"""Avaliação objetiva das vozes pt-BR (PoC-2): desempenho e características acústicas.

Mede, para cada voz, com as mesmas frases:
- tempo de síntese e RTF (tempo de síntese / duração do áudio);
- frequência fundamental (F0) mediana, para separar vozes graves e agudas;
- velocidade (sílabas aproximadas por segundo) e fração de silêncio;
- pico e "clipping".
Gera os WAVs e uma página de audição às cegas (rótulos embaralhados) para o responsável.

Uso: python bench.py --voices-dir <pasta> --out <pasta de saída>
"""

from __future__ import annotations

import argparse
import html
import json
import os
import random
import re
import time

import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # o modo isolado (-I) não inclui a pasta do script
from worker import Engines, write_wav  # noqa: E402

SENTENCES = [
    "Bem-vindos ao PodcastIA, o programa em que inteligências artificiais conversam sobre grandes perguntas.",
    "A humanidade deveria buscar a imortalidade?",
    "Eu discordo: viver para sempre não resolveria o medo de perder quem amamos.",
    "Em 2045, talvez metade da população mundial tenha mais de sessenta anos.",
    "A OMS e a ONU publicam relatórios sobre envelhecimento desde a década de 1990.",
    "Espera aí, você está dizendo que a morte dá sentido à vida? Isso me parece exagero!",
    "Não sei se concordo, mas é uma hipótese interessante, e vale a pena examinar.",
    "O software usa machine learning e um pipeline de dados no backend.",
    "Pão, coração, mãe, irmã e ação: as vogais nasais precisam soar claras.",
    "Quanto custaria? Algo como três mil e quinhentos reais por mês, ou 12,5% da renda.",
    "Obrigado pela pergunta. Vou responder em duas partes.",
    "E com isso encerramos o episódio de hoje. Até a próxima!",
]

VOICES = [
    ("piper", "cadu"),
    ("piper", "jeff"),
    ("piper", "faber"),
    ("kokoro", "pf_dora"),
    ("kokoro", "pm_alex"),
    ("kokoro", "pm_santa"),
]


def f0_median(audio: np.ndarray, rate: int) -> float | None:
    """F0 mediano por autocorrelação em quadros de 40 ms (60–400 Hz), só nos quadros com voz."""
    frame = int(rate * 0.04)
    hop = int(rate * 0.01)
    lo, hi = int(rate / 400), int(rate / 60)
    values = []
    for start in range(0, len(audio) - frame, hop):
        x = audio[start : start + frame]
        x = x - x.mean()
        energy = float(np.dot(x, x))
        if energy < 1e-3 * frame * 0.01:
            continue
        ac = np.correlate(x, x, mode="full")[frame - 1 :]
        if ac[0] <= 0:
            continue
        seg = ac[lo:hi]
        lag = int(np.argmax(seg)) + lo
        if ac[lag] / ac[0] > 0.45:
            values.append(rate / lag)
    return float(np.median(values)) if values else None


def silence_fraction(audio: np.ndarray, rate: int) -> float:
    frame = int(rate * 0.02)
    if len(audio) < frame:
        return 1.0
    frames = audio[: len(audio) // frame * frame].reshape(-1, frame)
    rms = np.sqrt((frames**2).mean(axis=1))
    return float((rms < 0.01).mean())


def syllables(text: str) -> int:
    return len(re.findall(r"[aeiouáéíóúâêôãõàü]+", text.lower()))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--voices-dir", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    engines = Engines(args.voices_dir)
    results = []
    for engine, voice in VOICES:
        engines.synthesize(engine, voice, "Aquecimento.", 1.0)  # carrega o modelo fora da medição
        synth_total = audio_total = 0.0
        first_ms = []
        f0s, sil, peaks, clipped = [], [], [], 0
        syl = 0
        for i, text in enumerate(SENTENCES):
            t = time.perf_counter()
            audio, rate = engines.synthesize(engine, voice, text, 1.0)
            ms = (time.perf_counter() - t) * 1000
            first_ms.append(ms)
            synth_total += ms / 1000
            dur = len(audio) / rate
            audio_total += dur
            syl += syllables(text)
            f = f0_median(audio, rate)
            if f:
                f0s.append(f)
            sil.append(silence_fraction(audio, rate))
            peaks.append(float(np.abs(audio).max()) if len(audio) else 0.0)
            clipped += int((np.abs(audio) >= 0.999).sum())
            write_wav(os.path.join(args.out, f"{engine}-{voice}-{i + 1:02d}.wav"), audio, rate)
        results.append(
            {
                "engine": engine,
                "voice": voice,
                "sampleRate": rate,
                "rtf": synth_total / audio_total,
                "synthMsMedian": float(np.median(first_ms)),
                "synthMsMax": float(np.max(first_ms)),
                "audioSeconds": audio_total,
                "f0MedianHz": float(np.median(f0s)) if f0s else None,
                "syllablesPerSecond": syl / audio_total,
                "silenceFraction": float(np.mean(sil)),
                "peakMax": float(np.max(peaks)),
                "clippedSamples": clipped,
            }
        )
        print(json.dumps(results[-1]), flush=True)
    with open(os.path.join(args.out, "resultados.json"), "w", encoding="utf-8") as fh:
        json.dump({"sentences": SENTENCES, "results": results}, fh, ensure_ascii=False, indent=2)

    # Página de audição às cegas: letras embaralhadas; a chave fica em chave.json.
    order = list(range(len(VOICES)))
    random.Random(20261207).shuffle(order)
    letters = "ABCDEF"
    key = {letters[pos]: f"{VOICES[idx][0]}:{VOICES[idx][1]}" for pos, idx in enumerate(order)}
    with open(os.path.join(args.out, "chave.json"), "w", encoding="utf-8") as fh:
        json.dump(key, fh, indent=2)
    rows = []
    for i, text in enumerate(SENTENCES):
        cells = "".join(
            f'<td><b>{letters[pos]}</b><br><audio controls preload="none" src="{VOICES[idx][0]}-{VOICES[idx][1]}-{i + 1:02d}.wav"></audio></td>'
            for pos, idx in enumerate(order)
        )
        rows.append(f"<tr><th>{i + 1}. {html.escape(text)}</th>{cells}</tr>")
    page = (
        '<!doctype html><meta charset="utf-8"><title>Audição às cegas — vozes pt-BR</title>'
        "<style>body{font-family:system-ui;margin:2rem}td,th{border:1px solid #ccc;padding:.4rem;vertical-align:top}"
        "th{text-align:left;max-width:22rem;font-weight:500}audio{width:11rem}</style>"
        "<h1>Audição às cegas — vozes pt-BR</h1><p>Dê uma nota de 1 a 5 para naturalidade e clareza de cada letra. "
        "A chave está em chave.json (não abra antes).</p><table>" + "".join(rows) + "</table>"
    )
    with open(os.path.join(args.out, "audicao.html"), "w", encoding="utf-8") as fh:
        fh.write(page)


if __name__ == "__main__":
    main()
