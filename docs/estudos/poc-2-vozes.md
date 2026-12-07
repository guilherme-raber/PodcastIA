# PoC-2 — Vozes locais em pt-BR: medições e escolha

- **Data:** 2026-12-07
- **Máquina:** Ryzen 7 5700X, 16 GB, só CPU
- **Ferramentas:** Piper 1.9.0 (`piper-tts`) e kokoro-onnx 0.6.1 com Kokoro-82M v1.0 fp32, num ambiente Python isolado na pasta de dados
- **Script:** `tools/tts/bench.py`, com as mesmas 12 frases (números, siglas, estrangeirismos, nasais, perguntas e exclamações)

## Origem e integridade dos downloads

| Item | Fonte | Verificação |
| --- | --- | --- |
| `piper-tts` 1.9.0, `kokoro-onnx` 0.6.1 e dependências | PyPI, só binários (`--only-binary :all:`) | hashes no `pip-report.json` da pasta de ferramentas |
| Vozes Piper `cadu`, `jeff`, `faber` (medium) | Hugging Face `rhasspy/piper-voices` | SHA-256 iguais aos do LFS (`d5a662e3…`, `82ddcdb0…`, `75e913eb…`) |
| `kokoro-v1.0.onnx` e `voices-v1.0.bin` | release `model-files-v1.1` do kokoro-onnx | SHA-256 iguais aos digests do GitHub (`beb0d184…`, `bca610b8…`) |
| FFmpeg 9.1 essentials | gyan.dev, build indicado pelo ffmpeg.org | SHA-256 igual ao `.sha256` publicado (`b9bbbb3a…`) |

## Medições

| Voz | RTF | Síntese por frase (mediana) | F0 mediano | Sílabas/s |
| --- | --- | --- | --- | --- |
| Piper cadu | 0,032 | 157 ms | 138 Hz | 4,8 |
| Piper jeff | 0,034 | 166 ms | 149 Hz | 4,9 |
| Piper faber | 0,032 | 154 ms | 165 Hz | 5,2 |
| Kokoro pf_dora | 0,232 | 1.126 ms | 177 Hz | 4,9 |
| Kokoro pm_alex | 0,205 | 992 ms | 137 Hz | 4,8 |
| Kokoro pm_santa | 0,225 | 1.170 ms | 142 Hz | 4,7 |

- **Desempenho:** todas cumprem o critério RTF ≤ 0,5. O Piper é cerca de 7× mais rápido que o Kokoro.
- **Nível:** o Piper saía com pico 1,0 e alguns estouros, e o Kokoro com pico de cerca de 0,58. O worker agora normaliza cada clipe: RMS de −20 dBFS nos trechos com voz, pico até 0,95.
- **Distância de timbre:** medida pelo MFCC médio padronizado; quanto maior, mais diferentes as vozes.

| | pf_dora | pm_alex | pm_santa | cadu | faber | jeff |
| --- | --- | --- | --- | --- | --- | --- |
| pf_dora | 0 | 4,81 | 6,65 | 5,17 | 6,36 | 6,10 |
| faber | 6,36 | 8,02 | 8,12 | 6,74 | 0 | 8,24 |
| jeff | 6,10 | 6,53 | 8,49 | 6,76 | 8,24 | 0 |

## Escolha (configurável no `/control`)

| Participante | Voz | Por quê |
| --- | --- | --- |
| Apresentador (Claude Opus 5.5) | Piper **faber** | a mais distante das outras duas (8,24 e 6,36) e a mais rápida |
| GPT-6 Luna | Kokoro **pf_dora** | única voz feminina (177 Hz), o que dá o contraste mais fácil de perceber |
| Claude Sonnet 5.5 | Piper **jeff** | distância de 8,24 do faber e 6,10 da pf_dora, com tom diferente (149 Hz) |

O trio faber, jeff e pm_santa seria o mais distante em timbre (mínimo de 8,1), mas não tem nenhuma voz feminina. A pm_santa também tende a ser uma voz caricata, de "Papai Noel".

**Limitação honesta:** eu não escuto áudio. Naturalidade e clareza **não foram avaliadas por audição**; os números acima medem desempenho e distinção, não qualidade percebida. A página `avaliacao-vozes/audicao.html`, na pasta de dados, permite a audição às cegas: são 6 vozes × 12 frases, com a chave em `chave.json`. A escolha final cabe ao responsável.

## Licenças e uso no YouTube

- **cadu e jeff:** conjunto de dados CC0, ajuste fino a partir de `rdh` (CC0). O model card é da versão retreinada.
- **faber:** conjunto de dados CC0, a partir de `hifi_tts_92` (Hi-Fi TTS, CC BY 4.0). Exige crédito na descrição do vídeo, por exemplo: "Voz faber (Piper), derivada do Hi-Fi TTS — CC BY 4.0".
- **Kokoro-82M e vozes:** Apache-2.0.
- **Motores e fonemas:** o Piper (GPL-3.0) e o espeak-ng (GPL-3.0) rodam como **processo separado** e não são redistribuídos pelo repositório.
- **FFmpeg:** build GPLv3 com libx264, usado como programa externo e não redistribuído.
