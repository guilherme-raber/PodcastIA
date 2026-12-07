/**
 * Banco de frases da simulação (pt-BR). Conteúdo propositalmente genérico:
 * serve apenas para exercitar turnos, streaming, interrupções e perguntas.
 * Placeholders: {tema}, {outro}, {apresentador}.
 */
export interface PhraseBank {
  readonly openers: readonly string[];
  readonly reactions: readonly string[];
  readonly reactionsToHost: readonly string[];
  readonly reactionsToInterruption: readonly string[];
  readonly middles: readonly string[];
  readonly closersToOther: readonly string[];
  readonly closersToHost: readonly string[];
  readonly closersToAll: readonly string[];
}

export const DEFAULT_PHRASES: PhraseBank = {
  openers: [
    "Que bom começar falando de {tema}.",
    "Vou abrir com uma provocação sobre {tema}.",
    "Eu gosto desse tema porque ele parece simples até a gente olhar de perto.",
  ],
  reactions: [
    "Concordo em boa parte com o que foi dito.",
    "Acho que esse ponto merece um cuidado extra.",
    "Eu vejo isso de um jeito um pouco diferente.",
    "Boa pergunta, e não tenho certeza da resposta.",
    "Isso me lembra uma distinção importante.",
    "Tem algo nesse argumento que me incomoda um pouco.",
  ],
  reactionsToHost: [
    "Boa observação, {apresentador}.",
    "Faz sentido o que você trouxe.",
    "Entendi o seu ponto, e ele muda um pouco a conversa.",
  ],
  reactionsToInterruption: [
    "Claro, vamos por esse caminho então.",
    "Justo, eu estava me alongando.",
  ],
  middles: [
    "Quando a gente olha para {tema} com calma, aparecem mais perguntas do que respostas.",
    "Uma parte do que se diz sobre {tema} é evidência sólida, e outra parte é intuição bem contada.",
    "O interessante é como o assunto muda dependendo da escala em que a gente observa.",
    "Existe um risco de simplificar demais e perder justamente o que é mais curioso.",
    "Se eu tivesse que resumir, diria que o contexto histórico explica muita coisa.",
    "Tem um exemplo concreto que ajuda a pensar nisso, e ele é menos óbvio do que parece.",
    "Nem sempre o consenso atual vai se manter, e tudo bem.",
    "Vale separar o que sabemos, o que suspeitamos e o que é só especulação.",
  ],
  closersToOther: [
    "{outro}, você concorda com essa leitura?",
    "{outro}, como você enxerga esse ponto?",
    "Fico curioso para saber se {outro} vê alguma falha nesse raciocínio.",
  ],
  closersToHost: [
    "{apresentador}, qual é a sua impressão sobre isso?",
    "{apresentador}, você já teve alguma experiência pessoal com {tema}?",
    "Queria ouvir você, {apresentador}: isso faz sentido para quem está assistindo?",
  ],
  closersToAll: [
    "Acho que esse é um bom ponto de partida.",
    "Pelo menos é assim que eu vejo, por enquanto.",
  ],
};
