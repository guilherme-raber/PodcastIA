# ADR 0002 — Orquestrador no servidor local; telas /stage e /control separadas

- **Status:** aceita (PoC-0), **emendada** em 2026-12-07 (ver o final)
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

## Emenda — 2026-12-07: produção nativa, OBS opcional

A [visão do produto](../visao.md) passou a incluir gravação, edição e render nativos. O orquestrador no servidor continua a decisão certa; mudam três pontos:

- **O palco ao vivo deixa de ser o produto final.** O `/stage` vira monitor e *preview* da conversa e, opcionalmente, fonte para o OBS em transmissões ao vivo ([ADR 0010](0010-obs-opcional.md)). O vídeo final é renderizado depois, a partir do pacote do episódio.
- **O estado em memória não basta.** O servidor passará a gravar um registro de eventos *append-only* em disco desde o primeiro evento ([ADR 0006](0006-pacote-do-episodio.md)). O snapshot continua sendo o protocolo das telas.
- **O `/stage` somente leitura não é suficiente para o áudio.** Um cliente com papel próprio (`engine`) vai tocar as vozes, capturar o microfone e informar posições no relógio de mídia ([ADR 0007](0007-separacao-geracao-reproducao-gravacao-pos.md), [ADR 0008](0008-relogio-de-midia.md)).
