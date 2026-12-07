# Roadmap

- **Atualizado em:** 2026-12-07 (contas verificadas, esforço configurável, estudo de créditos por app)
- Cada etapa tem **critérios de aceitação definidos antes** de começar, termina com evidências registradas e só avança com a aprovação explícita do responsável pelo produto.
- **Restrições permanentes:**
  - custo adicional US$ 0; nenhuma API paga, nenhum fallback pago, nenhuma compra automática de créditos;
  - nenhuma troca silenciosa de modelo e nenhuma autenticação não oficial;
  - processamento audiovisual inteiramente local;
  - compatibilidade com publicação no YouTube;
  - credenciais seguras e arquitetura modular.

## Visão geral

| Etapa | Entrega verificável | Estado |
| --- | --- | --- |
| ✅ PoC-0 | Dinâmica e visual com participantes simulados ([validação](poc-0-validacao.md)) | concluída |
| ✅ PoC-1a | Estudo de viabilidade e [ADR 0012](adr/0012-acesso-aos-modelos.md) rev. 2 (assinaturas, custo zero) | aprovada |
| **PoC-1b** | Conversa real em texto pelas assinaturas ([estado](poc-1b-status.md)) | incrementos 1 e 2 prontos |
| ↳ 1b.R | Revisão independente, correções, integração das branches, guia de contas | ✅ concluída (PRs #1–#3 na `main`) |
| ↳ 1b.A | Contas reais conectadas, **sem nenhuma requisição de inferência** | ✅ contas verificadas; esforço configurável; salvaguarda de créditos |
| ↳ 1b.S | Primeiras requisições reais e sessão curta em texto, com medições | ✅ teste de fumaça real: esforço, streaming, interrupção e identidade ([evidências](poc-1b-status.md)) |
| PoC-2 | Voz local em pt-BR: Piper × Kokoro, uma voz por participante | ✅ técnica: motores instalados e verificados, RTF de 0,03 a 0,23, 3 vozes escolhidas ([estudo](estudos/poc-2-vozes.md)); falta a audição às cegas do responsável |
| PoC-3 | Reprodução do áudio e ondas sonoras derivadas do áudio real | ◐ relógio de mídia no servidor (tempo ativo do episódio); texto no tempo do áudio; ondas reais no vídeo. Falta tocar o áudio no palco ao vivo |
| PoC-4 | Gravação por participante, pacote do episódio, persistência e *replay* | ◐ clipes, cortes, 3 faixas de 48 kHz alinhadas e mix. Falta o *replay* no palco |
| PoC-5 | Transcrição com timestamps e legendas SRT/VTT sincronizadas | ✅ transcript.json, SRT, VTT e ASS a partir dos clipes tocados (tempo por frase; palavra estimada) |
| PoC-6 | Render local com FFmpeg: MP4 1920×1080 sem OBS | ✅ H.264 High + AAC 48 kHz; ensaio de 71 s renderizado em cerca de 11 s |
| PoC-7 | Edição não destrutiva e re-render | — |
| **Marco E1** | Primeiro episódio experimental audiovisual (5 min) | ⏸️ ensaio simulado completo até o MP4 feito; episódio real aguarda a renovação da cota do Claude (janela de 5 h em 95%) |
| Depois | Voz do apresentador humano (STT), Shorts 1080×1920, títulos e descrições, biblioteca de episódios | — |

A ordem segue a dependência real: não há o que gravar sem voz, não há o que legendar sem gravação com tempo, e não há o que renderizar sem legendas e níveis de áudio. Cada etapa é pequena o bastante para ser revisada sozinha.

---

## PoC-1b — Conversa real em texto

### 1b.R — Revisão e preparação (concluída)

**Aceitação:**
- revisão independente por subagentes de segurança/autenticação e de concorrência/streaming/sessões, com cada achado classificado (confirmado, plausível, descartado);
- achados confirmados corrigidos, **cada um com um teste que falhava antes da correção**;
- `npm run typecheck`, `npm test` e `npm run build` limpos localmente e no CI (Windows e Ubuntu);
- branches integradas numa sequência revisável e documentação atualizada;
- [guia de conexão das contas](guia-contas.md) com os passos oficiais.

### 1b.A — Contas reais (intervenção do responsável)

O responsável instala o Claude Code, faz os logins e confere as configurações de cobrança, seguindo o [guia](guia-contas.md). O PodcastIA só consulta o estado das contas: `claude auth status` e a lista de modelos do ChatGPT. **Nenhuma requisição de inferência é feita.**

**Aceitação:**
- `/control` mostra o Claude Code com a **assinatura** (`authMethod = claude.ai`);
- o ChatGPT aparece conectado com o selo "Using ChatGPT plan" e a lista de modelos da conta;
- nenhum bloqueio além da confirmação dos créditos;
- credenciais do ChatGPT cifradas na pasta de dados, e `git status` sem nenhum arquivo novo.

### 1b.S — Primeiras requisições reais

**Pré-requisito:** a confirmação, no chat, de que nenhuma das contas usará créditos adicionais.
- **ChatGPT:** limite do PodcastIA abaixo de 100% em App limits; é um bloqueio oficial e vale só para este app.
- **Claude:** o interruptor de créditos vale para a conta toda, e não existe bloqueio só para o PodcastIA. Pelo estudo de [créditos por app](estudos/creditos-por-app.md), há duas opções:
  - desligar os créditos durante as sessões do PodcastIA;
  - aceitar o risco residual da salvaguarda de melhor esforço (`creditRisk`).
- **Cota compartilhada:** o Claude Desktop e o PodcastIA dividem a mesma janela de 5 horas. As sessões reais devem começar com a janela renovada.

1. **Teste de fumaça:** uma fala de cada IA com tema neutro.
   - Confere o formato real do stream, o modelo efetivo informado e o consumo de cota.
   - Ajusta os adaptadores se o formato real divergir das simulações.
2. **Esforço de raciocínio configurável por participante** (✅ implementado no incremento 2), somente com valores documentados pelo fornecedor para o modelo escolhido.
   - O valor solicitado entra no manifesto; um valor não suportado é recusado antes de iniciar, nunca trocado em silêncio.
   - Falta confirmar no teste de fumaça que o ChatGPT aceita `reasoning.effort` pelo plano e que o `--effort` do Claude Code tem efeito.
   - Falta também validar a salvaguarda de créditos com a saída real do `rate_limit_event`.
3. **Sessão curta em texto** (10–15 min) com a rubrica editorial abaixo.

**Aceitação:**
- falas reais das duas IAs com o modelo efetivo registrado, ou "não informado";
- uma cota esgotada (se ocorrer) pausa o episódio, e a retomada é manual;
- latência até a primeira frase e consumo de cota medidos e registrados em `docs/`;
- nenhum aumento de cobrança nas páginas de uso das contas.

**Rubrica editorial (1 a 5):**
- naturalidade;
- tamanho dos turnos;
- profundidade;
- discordâncias genuínas, sem bajulação mútua;
- perguntas pertinentes ao apresentador;
- erros factuais percebidos.

**Decisão:** "seguir", "ajustar" ou "parar", registrada com evidências.

---

## PoC-2 — Voz local em português brasileiro

**Candidatos** ([revisão da PoC-1a](estudos/poc-1a-revisao-assinaturas.md)):

| Motor | Licença | Vozes pt-BR |
| --- | --- | --- |
| Piper | Motor GPL-3.0, executado como processo separado | `cadu`, `jeff`, `faber`; todas masculinas |
| Kokoro-82M | Apache-2.0; depende do espeak-ng (GPL-3.0) à parte | `pf_dora` (feminina); `pm_alex` e `pm_santa` (masculinas) |

Os dois rodam em CPU (Ryzen 7 5700X). Uma ADR de TTS registra a escolha.

**Avaliação comparativa:**
- **naturalidade:** teste de audição às cegas pelo responsável, com as mesmas 12 frases nos dois motores (números, siglas, estrangeirismos, perguntas e exclamações) e nota de 1 a 5;
- **desempenho:** fator de tempo real (RTF) e tempo até o primeiro áudio, medidos nesta máquina;
- **licenciamento:** código, pesos e conjunto de dados de cada voz, com a voz base do `faber` resolvida.

**Implementação:**
- serviço de TTS como **processo local separado**, atrás do contrato `Voice`;
- uma voz configurável por participante, inclusive o apresentador (o Marco E1 precisa de três vozes);
- clipes salvos por fala, com a duração de cada frase;
- velocidade da fala configurável.

**Aceitação:**
- três vozes distintas, reconhecíveis numa audição às cegas;
- RTF ≤ 0,5, ou seja, a síntese anda à frente da reprodução;
- nenhuma chamada de rede durante a síntese;
- licenças de todas as vozes escolhidas compatíveis com um canal monetizado;
- a escolha documentada em ADR, com as medições.

## PoC-3 — Reprodução e ondas sonoras reais

- O **motor de áudio** roda no navegador e toca os clipes; seu relógio é a referência da linha do tempo ([ADR 0008](adr/0008-relogio-de-midia.md), a validar aqui).
- O texto apresentado avança pelo **tempo real do áudio**, não mais por palavras por minuto.
- As ondas do palco vêm da **energia (RMS) do áudio que está tocando**; nada é sorteado.

**Aceitação:**
- interromper corta o áudio em até 150 ms;
- pausar congela o áudio e o texto, e retomar continua do mesmo ponto;
- a forma de onda de uma fala corresponde ao envelope calculado do seu clipe (teste automatizado);
- nenhuma animação simulada quando há áudio real; a simulação continua disponível só para participantes simulados.

## PoC-4 — Gravação e pacote do episódio

Formato do pacote segundo a [ADR 0006](adr/0006-pacote-do-episodio.md):
- `formatVersion`;
- manifesto com a identidade imutável;
- eventos com timestamp no tempo de mídia;
- clipes de TTS;
- faixas por participante reconstruídas dos clipes e dos eventos de início e corte.

O *replay* de um episódio salvo acontece no palco.

**Aceitação:**
- **teste de ouro:** o estado reconstruído de `events.jsonl` é igual ao estado final ao vivo;
- três faixas WAV com a mesma duração e alinhadas ao evento de início;
- alterar a configuração depois da gravação não muda o *replay*;
- uma queda do servidor no meio do episódio preserva tudo até o último evento.

## PoC-5 — Transcrição e legendas

- Transcrição com timestamps por frase, obtidos da própria síntese; por palavra, quando a síntese ou um alinhamento local fornecer.
- Exportação em SRT e VTT, com quebra de linhas adequada à leitura: no máximo 2 linhas e cerca de 42 caracteres por linha.

**Aceitação:**
- o início de cada legenda fica a até 200 ms do início real da frase no áudio (medido);
- falas interrompidas aparecem só até o ponto realmente ouvido.

## PoC-6 — Render local com FFmpeg

- Uma ADR de render compara a composição por filtros do FFmpeg com quadros gerados pelo palco num navegador *headless* e enviados ao FFmpeg.
- O FFmpeg é instalado pelo responsável a partir de uma fonte oficial e usado como **processo externo**; o PodcastIA não o redistribui.
- O render usa a identidade gravada no manifesto e as ondas calculadas do áudio.

**Aceitação:**
- MP4 com vídeo H.264 1920×1080 e áudio AAC 48 kHz, no padrão recomendado de envio para o YouTube;
- um episódio de 5 minutos é renderizado nesta máquina em até 15 minutos;
- renderizar duas vezes o mesmo pacote produz o mesmo resultado;
- legendas exportadas e, opcionalmente, gravadas no vídeo;
- nenhum uso do OBS.

## PoC-7 — Edição não destrutiva

- Lista de cortes em `edits/*.json`.
- O render aplica os cortes; os originais nunca são alterados.

**Aceitação:**
- remover um trecho e renderizar de novo deixa áudio, legendas e ondas consistentes;
- desfazer os cortes reproduz o render original.

---

## Marco E1 — Primeiro episódio experimental audiovisual

| Item | Valor |
| --- | --- |
| Apresentador | Claude Opus (este agente), operando o `/control` como um apresentador humano, com uma voz TTS própria |
| Participante 1 | Modelo OpenAI com esforço de raciocínio "Extra High", **se documentado** para o modelo pelo ChatGPT plan usage |
| Participante 2 | Claude Sonnet com esforço "Medium", **se documentado** para o Claude Code |
| Idioma | Português brasileiro |
| Tema | "A humanidade deveria buscar a imortalidade?" |
| Duração | Cerca de 5 minutos de áudio e vídeo |

**Regras:**
- conversa espontânea: nenhuma fala das IAs escrita antes e nenhuma resposta simulada;
- o apresentador testa naturalmente intervenções, interrupções, perguntas entre participantes, discordâncias, continuidade do contexto, alternância de falas e encerramento;
- disponibilidade dos modelos e dos níveis de esforço confirmada em documentação oficial antes do uso;
- se algo não estiver disponível, o substituto é **proposto ao responsável**, nunca trocado em silêncio.

**Pré-requisitos:**
- PoC-2 a PoC-6 aceitas;
- um ensaio completo com participantes simulados, do episódio até o MP4.

**Entregáveis:**
- MP4 1080p e áudio completo (mix);
- três faixas individuais de áudio;
- transcrição com timestamps, legendas SRT e manifesto;
- relatório técnico com bugs, latência, desempenho e limitações;
- avaliação da naturalidade da conversa e das vozes.

Os originais do pacote ficam preservados para novas edições e renders.

**Riscos já conhecidos:**
- a cota do Claude usada pelo apresentador (esta sessão) e pelo participante Claude Sonnet pode ser a mesma janela da assinatura;
- o YouTube exige marcar como "conteúdo alterado ou sintético" vozes realistas geradas por IA. O relatório indicará isso.

---

## Decisões em aberto

| Decisão | Recomendação atual | Necessária até |
| --- | --- | --- |
| Pausa e gravação | O tempo de mídia não avança na pausa e nada é gravado | PoC-4 |
| Motor de TTS | Sai da avaliação comparativa | PoC-2 |
| Abordagem de render | Sai da ADR de render | PoC-6 |
| Fone de ouvido para o apresentador humano | Sim (faixa de microfone limpa) | Voz do apresentador |
| Transmissão ao vivo | Define a prioridade da integração com o OBS | MVP |

Histórico: as perguntas e regras da PoC-1a estão no [estudo de viabilidade](estudos/poc-1a-viabilidade.md) e na [revisão sobre as assinaturas](estudos/poc-1a-revisao-assinaturas.md).
