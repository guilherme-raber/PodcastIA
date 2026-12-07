# ADR 0002 — Orquestrador no servidor local; telas /stage e /control separadas

- **Status:** aceita (PoC-0)
- **Data:** 2026-12-07

## Contexto

O palco é capturado pelo OBS, de preferência como *Browser Source*, que é uma instância separada do navegador. Se a lógica da conversa rodasse na página, o OBS teria uma cópia própria do estado. Além disso, nas próximas etapas as chaves de API, a gravação de faixas, as transcrições e o registro de custos **não podem** ficar no navegador.

## Decisão

- O **orquestrador roda num servidor Node local** e é a única fonte da verdade.
- Duas telas independentes conectadas por WebSocket:
  - `/stage`: somente leitura, 1920×1080, sem controles. É a tela do OBS.
  - `/control`: painel do apresentador, que envia comandos.
- O servidor transmite o **snapshot completo** a cada mudança e a cada nova conexão.

## Alternativas consideradas

- *Tudo no navegador, com captura de janela no OBS*: mais simples na PoC-0, mas exigiria mover a lógica para o servidor na PoC-1, e a captura de janela é mais frágil que o Browser Source.
- *Patches incrementais em vez de snapshots*: otimização prematura. O snapshot envia só as últimas 40 falas, o que mantém o tamanho limitado.

## Consequências

- Reconexão e recarga de página são triviais: basta receber o próximo snapshot.
- O estado fica **em memória**: reiniciar o servidor perde o episódio em andamento. Isso é aceitável na PoC-0; a persistência entra junto com as transcrições.
- O palco pode rodar no OBS enquanto o controle roda em qualquer outra janela ou monitor da mesma máquina.
