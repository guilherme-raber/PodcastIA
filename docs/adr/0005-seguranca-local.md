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

## Emenda — 2026-12-07 (revisão independente da PoC-1b)

**Modelo de ameaça explícito.** O servidor protege contra **sites abertos no navegador**: o cabeçalho Host barra o DNS rebinding, o Origin barra o WebSocket entre origens, e o retorno de login não aceita um `state` diferente. Ele **não** protege contra **outros processos da própria máquina**. Qualquer programa local pode abrir uma conexão com `127.0.0.1` sem Origin, e nenhum segredo distribuído pela própria página resolveria isso, porque esse programa também consegue ler a página.

Por isso o PodcastIA assume **um computador de uso pessoal, com um único usuário do Windows**. Um processo que já roda com o seu usuário teria acesso às suas credenciais de qualquer forma.

Medidas para reduzir o impacto:
- **Comando do Claude Code restrito:** só o nome `claude`/`claude.exe`/`claude.cmd` ou um caminho absoluto local até ele. Caminhos de rede (UNC) e relativos são recusados.
- **Executáveis do sistema** (PowerShell, `cmd.exe`, `taskkill`) chamados pelo caminho absoluto em `System32`, nunca pelo nome. No Windows, a busca pelo nome olha primeiro a pasta atual.
- **Telas sem detalhes técnicos:** erros inesperados de um participante aparecem como mensagem genérica; o detalhe, mascarado, vai só para o log do servidor.

Se o PodcastIA passar a rodar numa máquina com mais de um usuário, será preciso um token por execução, exibido só no terminal e exigido no WebSocket (como faz o Jupyter). Isso fica registrado como decisão futura.
