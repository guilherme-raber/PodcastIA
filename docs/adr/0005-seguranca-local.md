# ADR 0005 — Servidor acessível somente pela própria máquina

- **Status:** aceita (PoC-0)
- **Data:** 2026-12-07

## Contexto

O servidor controla o episódio e, no futuro, terá acesso a chaves de API. Mesmo ouvindo só em loopback, qualquer site aberto no navegador poderia tentar falar com `127.0.0.1` (WebSocket entre origens, ou DNS rebinding).

## Decisão

- Escuta em **`127.0.0.1` por padrão**. `PODCASTIA_HOST` só aceita `127.0.0.1`, `::1` ou `localhost`; qualquer outro valor impede a inicialização.
- **Cabeçalho Host** precisa ser `127.0.0.1:<porta>`, `localhost:<porta>` ou `[::1]:<porta>`; caso contrário, a resposta é 403 (defesa contra DNS rebinding).
- **Origin** do WebSocket precisa ser uma dessas mesmas origens. Clientes sem Origin (scripts locais e testes) são aceitos, porque navegadores sempre enviam Origin.
- **Papéis**: só `role=control` envia comandos; `role=stage` é somente leitura.
- **Validação estrita** das mensagens (tamanho máximo, campos permitidos, `requestId`).
- **Cabeçalhos**: CSP restritiva em produção (`script-src 'self'`, `connect-src` limitado ao próprio servidor), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.

## Consequências

- O palco não pode ser embutido em `<iframe>` (`frame-ancestors 'none'`). O OBS Browser Source não usa iframe, então isso não o afeta.
- Usar o controle por outro dispositivo da rede (um celular, por exemplo) está fora do escopo e exigiria autenticação, numa decisão futura.
