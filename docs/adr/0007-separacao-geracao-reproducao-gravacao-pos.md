# ADR 0007 — Separação entre geração, reprodução, gravação e pós-produção

- **Status:** aceita
- **Data:** 2026-12-07

## Contexto

Com gravação, edição e render nativos, misturar as responsabilidades gera dois problemas: a lógica da conversa passaria a depender de detalhes de mídia, e o render passaria a depender da sessão ao vivo. Cada parte deve poder evoluir ou ser trocada sozinha.

## Decisão

Quatro responsabilidades, com dependências em um único sentido:

| Responsabilidade | O que faz | Onde | Não pode |
| --- | --- | --- | --- |
| **Geração** | `Mind` produz texto; o TTS produz áudio de cada fala | Servidor (adaptadores) | Tocar áudio ou decidir posições na linha do tempo |
| **Reprodução** | O motor de áudio toca as vozes, captura o microfone e informa posições reais no relógio de mídia | Cliente `engine` no navegador ([ADR 0008](0008-relogio-de-midia.md)) | Decidir turnos ou conteúdo |
| **Gravação** | Assina eventos e fluxos de áudio e escreve o pacote do episódio ([ADR 0006](0006-pacote-do-episodio.md)) | Servidor | Conhecer regras de conversa ou alterar a sessão |
| **Pós-produção** | Análise, edição, render, Shorts, legendas, exportação | Processo offline | Acessar a sessão ao vivo; ela só lê o pacote |

```
Geração ─► Orquestrador ─► Reprodução
   │            │              │
   └────────────┴── eventos ───┴──► Gravação ──► pacote ──► Pós-produção
```

- A **sessão não sabe que está sendo gravada.** O gravador é só mais um assinante dos eventos.
- O **contexto das IAs** usa o que a reprodução confirmou como apresentado ([ADR 0003](0003-maquina-de-estados-pausa-interrupcao.md)).
- A **pós-produção nunca chama a sessão.** Episódios antigos continuam renderizáveis mesmo que a sessão mude.

## Consequências

- Trocar um fornecedor de TTS não afeta a gravação nem o render de episódios já gravados.
- O render pode ser desenvolvido e testado com pacotes sintéticos, sem nenhuma API.
- É necessário um papel novo no protocolo (`engine`). Ele substitui a ideia de um papel `player` mencionada na ADR 0004.
