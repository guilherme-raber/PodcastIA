# ADR 0010 — OBS Studio como integração opcional

- **Status:** aceita
- **Data:** 2026-12-07

## Contexto

A PoC-0 foi pensada para ser capturada pelo OBS. A [nova visão](../visao.md) exige um produto autossuficiente, com gravação, edição e render nativos.

## Decisão

- **Nenhuma funcionalidade depende do OBS.** O caminho principal é gravar o pacote do episódio ([ADR 0006](0006-pacote-do-episodio.md)) e renderizar a partir dele.
- O `/stage` continua compatível com o OBS como *Browser Source* (1920×1080, sem controles). Isso serve para quem quiser **transmitir ao vivo** ou ter uma captura de segurança.
- Testes de aceitação de etapas futuras não exigem o OBS. Verificações com o OBS são opcionais e marcadas como tal.

## Consequências

- O critério "funcionar no OBS" da PoC-0 deixa de bloquear qualquer etapa; vira verificação opcional.
- A prioridade de polir o palco ao vivo depende da decisão sobre transmissões ao vivo (ver [roadmap](../roadmap.md)).
