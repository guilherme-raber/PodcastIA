# ADR 0001 — TypeScript, Node 24 e Vite, sem framework de UI

- **Status:** aceita (PoC-0)
- **Data:** 2026-12-07

## Contexto

Aplicação local no Windows 11, acessada pelo navegador e capturada pelo OBS. Nas próximas etapas haverá chamadas às APIs da Anthropic e da OpenAI (há SDKs oficiais em TypeScript), áudio no navegador (Web Audio) e um servidor local. Requisitos: poucas dependências, sem Docker e sem privilégios de administrador.

## Decisão

- **TypeScript** em todas as camadas, compartilhando tipos entre core, servidor e telas.
- **Node 24**. Em desenvolvimento, o Node executa `.ts` diretamente (*type stripping*); `tsc` faz a verificação estática e o build do servidor. Para manter compatibilidade, `erasableSyntaxOnly` está ativo: nada de `enum`, `namespace` ou *parameter properties*.
- **Vite** para a interface, em modo middleware dentro do próprio servidor no desenvolvimento (uma só porta) e como build estático em produção.
- **Sem framework de UI.** As telas só desenham um snapshot; as ondas são Canvas 2D. Reavaliar quando surgirem telas de configuração complexas.
- **`ws`** é a única dependência de execução.
- **Vitest** para os testes.

Dependências de desenvolvimento: `typescript`, `vite`, `vitest`, `@types/node`, `@types/ws`.

## Consequências

- Um só idioma e um só conjunto de tipos. O protocolo é tipado de ponta a ponta.
- Três tsconfigs (servidor sem DOM, web sem Node, testes). O core é verificado pelos dois primeiros, o que impede dependências acidentais de qualquer ambiente.
- Se no futuro for necessário STT local de alto desempenho (por exemplo, Whisper), ele pode rodar como processo auxiliar em Python, sem mudar a base.
