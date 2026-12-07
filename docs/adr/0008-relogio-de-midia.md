# ADR 0008 — Relógio de mídia como referência da linha do tempo

- **Status:** proposta (validar na PoC-4)
- **Data:** 2026-12-07

## Contexto

O servidor tem o próprio relógio, o navegador tem o relógio do áudio (`AudioContext`) e o microfone tem o relógio do dispositivo. Ao longo de uma hora, pequenas diferenças acumuladas dessincronizariam faixas, legendas e eventos. Instalar dependências nativas de áudio no Node, no Windows, contraria a diretriz de simplicidade.

## Decisão proposta

- O **motor de áudio** roda no navegador da máquina do apresentador, como cliente `engine`. Ele **toca as vozes e captura o microfone no mesmo `AudioContext`**, ou seja, com um único relógio de amostras.
- Esse relógio é o **relógio mestre** da linha do tempo do episódio.
- Eventos ligados ao som (início de uma fala, ponto de corte, fim de reprodução) recebem o timestamp do motor.
- Eventos de controle (comandos, mudanças de estado) são convertidos para o tempo de mídia por uma estimativa contínua da diferença entre os relógios do servidor e do motor.
- O microfone é enviado ao servidor em blocos PCM e gravado de forma incremental. Os clipes de TTS são salvos pelo servidor no momento da geração.

## Questões em aberto

- Pausa: a recomendação é que o tempo de mídia não avance e nada seja gravado durante a pausa. Depende da decisão do responsável pelo produto.
- Processamento do microfone no navegador (cancelamento de eco, controle automático de ganho, redução de ruído): com fone de ouvido, o ideal para gravação é desativar esses filtros.
- Precisão alvo da sincronização entre faixas e eventos: definir na PoC-4.

## Consequências

- Não há dependências nativas de áudio no Node.
- O navegador do motor precisa ficar aberto durante a gravação. Isso será tratado com avisos no `/control` e com gravação incremental, para não perder material numa queda.
