# ADR 0011 — Higiene do repositório público: credenciais, configuração privada e gravações

- **Status:** aceita
- **Data:** 2026-12-07

## Contexto

O repositório `guilherme-raber/PodcastIA` é **público**. As próximas etapas introduzem chaves de API, configuração pessoal (nome do apresentador, modelos, vozes) e gravações com a voz do apresentador. Qualquer desses itens no git seria exposto, e remover algo do histórico depois não garante que não foi copiado.

## Decisão

Proteção em camadas:

1. **Dados fora do repositório por padrão.** Episódios, gravações, renders e exportações ficam numa pasta de dados do usuário, configurável e **fora da pasta do projeto**. O padrão exato será definido na PoC-1b ou PoC-2. A pasta do projeto já fica em `Documentos\PodcastIA`, então os dados não podem ir para lá.
2. **Credenciais nunca em arquivos do projeto.** Ficam em variáveis de ambiente ou no Gerenciador de Credenciais do Windows (a decidir na PoC-1a/1b). Nunca em `config/studio.json`, em logs ou nos metadados dos episódios.
3. **`.gitignore` como defesa adicional:**
   - `.env*` (exceto `.env.example`), chaves e certificados (`*.pem`, `*.key`, `*.pfx`…), `credentials*.json`, `secrets*.json`;
   - `config/*`, exceto `config/*.example.json`;
   - pastas `episodes/`, `recordings/`, `renders/`, `exports/`, `data/`;
   - extensões de áudio e vídeo, com exceção explícita para fixtures sintéticas em `test/fixtures/`.
4. **Logs sem segredos.** Nenhum log pode registrar chaves, cabeçalhos de autenticação ou o conteúdo completo de requisições a provedores.
5. **Proteções do GitHub.** *Secret scanning* e *push protection* estão **ativos** neste repositório (verificado em 2026-12-07 pela API do GitHub). Devem continuar ativos.
6. **Revisão antes de cada commit.** Conferir `git status` e o diff; um verificador automático de segredos pode ser avaliado depois, como dependência de desenvolvimento.

## Verificação em 2026-12-07

O histórico completo foi verificado com padrões comuns de chaves e tokens (`sk-…`, `ghp_…`, `gho_…`, chaves privadas PEM, atribuições de `api_key`/`secret`). Nada foi encontrado. Nenhum arquivo de mídia ou de credenciais está versionado.

## Consequências

- Clonar o repositório nunca traz dados pessoais.
- O exemplo de configuração versionado precisa de *placeholders* e nunca pode conter valores reais.
- Se um segredo for versionado por engano: **revogar a chave imediatamente**. Reescrever o histórico não basta.

## Emenda — 2026-12-07: implementação na PoC-1b

- **Pasta de dados:** `%LOCALAPPDATA%\PodcastIA` no Windows (`$XDG_DATA_HOME/podcastia` nos demais sistemas), ou `PODCASTIA_DATA_DIR`. O servidor **recusa** iniciar com a pasta dentro do projeto.
- **Credenciais do ChatGPT:** cifradas com **DPAPI** do usuário atual (o mesmo mecanismo do Gerenciador de Credenciais do Windows), por meio do PowerShell do sistema, com os dados passados pela entrada padrão e nunca pela linha de comando. Em outros sistemas: arquivo 0600.
- **Credenciais do Claude:** nunca são lidas nem copiadas pelo PodcastIA. Ficam onde o Claude Code oficial as guarda.
- **Frontend:** recebe só estados e rótulos. O login do ChatGPT usa um ticket de uso único, e `id_token_hint` não é enviado, para o ID token nunca passar pelo navegador.
- **Logs:** toda mensagem passa por uma redação que mascara JWT, `Bearer`, parâmetros e campos de token.
- **Testes:** verificam que nenhuma mensagem enviada às telas e nenhum registro do episódio contém tokens.
