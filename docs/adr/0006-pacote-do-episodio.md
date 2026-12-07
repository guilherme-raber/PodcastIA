# ADR 0006 — Pacote do episódio e registro de eventos

- **Status:** aceita como direção; formato detalhado na PoC-2 (o subconjunto de eventos já na PoC-1b)
- **Data:** 2026-12-07

## Contexto

O produto precisa **renderizar de novo um episódio sem repetir a conversa**: outro template, outros cortes, Shorts, legendas melhores. Isso exige guardar **dados**, não pixels. O reducer puro da PoC-0 ([ADR 0003](0003-maquina-de-estados-pausa-interrupcao.md)) já permite reconstruir o estado a partir de uma sequência de eventos.

## Decisão

Cada episódio gera um **pacote versionado**: uma pasta autocontida, escrita de forma incremental e resistente a quedas.

```
<pasta de dados>/<episodeId>/
  manifest.json      versão do formato; tema; datas; cópia imutável da identidade
                     dos participantes (ADR 0009); versões de template e fontes
  events.jsonl       eventos da sessão, append-only, com timestamp na linha do tempo de mídia
  usage.jsonl        tokens e custos estimados por fala
  audio/host.flac    microfone do apresentador (a partir da PoC-4)
  audio/clips/…      áudio do TTS por fala (a partir da PoC-4)
  derived/           transcrição alinhada, níveis de áudio, sugestões (regeneráveis)
  edits/*.json       cortes e Shorts, não destrutivos
```

Regras:

1. **ID global do episódio** (ULID ou UUID). Os IDs de fala são relativos ao episódio.
2. **Append-only.** Eventos nunca são reescritos; correções são eventos novos.
3. **O original é imutável.** A edição e a pós-produção só escrevem em `edits/` e `derived/`.
4. **`derived/` é descartável.** Pode ser recalculado com ferramentas melhores no futuro.
5. **A trilha de áudio de uma IA não precisa ser "gravada":** ela é reconstruída exatamente a partir dos clipes de TTS e dos eventos de início e corte da reprodução.
6. **O formato tem versão** (`formatVersion`). Mudanças incompatíveis exigem migração explícita.
7. **Os dados ficam fora do repositório**, por padrão numa pasta de dados do usuário configurável ([ADR 0011](0011-higiene-do-repositorio-publico.md)).

## Consequências

- O renderizador e o editor só precisam do pacote; nunca dependem da sessão ao vivo.
- Um teste de ouro fica possível: reconstruir o estado a partir de `events.jsonl` e compará-lo com o estado final ao vivo.
- O registro mínimo da PoC-1b (transcrição, modelos, uso) já usa este formato de eventos, para não haver retrabalho.
- Espaço em disco: cerca de 0,5–1 GB por hora de episódio com áudio sem perdas. Aceitável para uso local.
