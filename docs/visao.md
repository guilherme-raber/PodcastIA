# Visão do produto

- **Atualizada em:** 2026-12-07
- **Substitui:** a visão inicial centrada na captura pelo OBS Studio

## Em uma frase

O PodcastIA é um **estúdio autossuficiente de podcasts com IA**: conduz uma conversa ao vivo entre um apresentador humano e modelos de IA, grava cada participante com precisão e transforma a gravação em episódios, cortes, Shorts, legendas e metadados, **sem repetir a conversa**.

## Participantes

- Na fase atual: **um apresentador humano e duas IAs**, de fornecedores configuráveis.
- Cada participante tem um **lugar** com identificador neutro (`host`, `ai-1`, `ai-2`), um nome de exibição, uma cor e, se for IA, um fornecedor, um modelo e uma voz. Tudo isso é configurável. Ver [ADR 0009](adr/0009-identidade-de-participantes.md).
- No palco aparece o **nome de exibição do modelo** como elemento principal e o **fornecedor** como elemento secundário. O identificador técnico completo fica no painel de controle e nos metadados.
- Participantes simulados exibem obrigatoriamente o marcador "simulação".

## Comportamento da conversa

- O apresentador define o tema e inicia o episódio; as IAs conversam entre si, compartilham o contexto e podem perguntar ao apresentador, que pode interromper a qualquer momento.
- As falas são naturais e curtas, e discordâncias não são forçadas.
- Pausar preserva a fala atual; interromper a cancela, e ela nunca é retomada ([ADR 0003](adr/0003-maquina-de-estados-pausa-interrupcao.md)).
- O contexto compartilhado contém só o que foi efetivamente apresentado.

## Produção nativa

| Capacidade | Descrição |
| --- | --- |
| Gravação nativa | Sem depender de software externo de captura |
| Faixas individuais | Áudio separado por participante |
| Registro de eventos | Linha do tempo com timestamps de tudo que aconteceu |
| Transcrição sincronizada | Por palavra, alinhada ao áudio |
| Render 1920×1080 | Episódio completo a partir da gravação |
| Editor | Cortes não destrutivos |
| Análise inteligente | Sugestão de momentos relevantes, títulos e descrições (sempre com aprovação humana) |
| Shorts 1080×1920 | Gerados a partir de trechos do episódio |
| Legendas automáticas | Sincronizadas; gravadas no vídeo ou exportadas |
| Exportação | Vídeo, áudio (mix e faixas) e legendas (SRT/VTT) |
| Re-renderização | Qualquer episódio pode ser renderizado de novo, com outro template ou outros cortes, a partir do pacote gravado |

## Princípios

1. **A conversa é matéria-prima.** Cada sessão produz um *pacote do episódio* versionado (eventos, áudio, metadados). Todo vídeo, corte ou Short é derivado dele ([ADR 0006](adr/0006-pacote-do-episodio.md)).
2. **Geração, reprodução, gravação e pós-produção são separadas** e se comunicam por contratos e pelo pacote ([ADR 0007](adr/0007-separacao-geracao-reproducao-gravacao-pos.md)).
3. **A identidade gravada é imutável.** O render usa a identidade salva no manifesto do episódio, nunca a configuração atual.
4. **Honestidade dos metadados.**
   - O modelo efetivo só é registrado quando o fornecedor o informa; nunca é inventado.
   - Nenhuma troca de modelo acontece silenciosamente.
   - Participantes simulados nunca se passam por reais.
5. **O OBS é opcional.** Pode servir para transmissões ao vivo, mas nenhuma funcionalidade depende dele ([ADR 0010](adr/0010-obs-opcional.md)).
6. **Repositório público, dados privados.** Credenciais, configuração privada e gravações nunca entram no git ([ADR 0011](adr/0011-higiene-do-repositorio-publico.md)).
7. **Uso oficial apenas.** Somente mecanismos de autenticação e automação oficialmente permitidos pelos fornecedores. "Tecnicamente possível" não significa "permitido".
8. **Simplicidade.** Nada de funcionalidades futuras sem necessidade concreta; cada etapa entrega algo verificável.

## Fora de escopo por enquanto

- Mais de três participantes (o layout e os Shorts são pensados para três).
- Uso do controle por outros dispositivos da rede (exigiria autenticação).
- Publicação automática no YouTube.

O plano de etapas está em [roadmap.md](roadmap.md).
