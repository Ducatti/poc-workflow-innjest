/**
 * Port: executar trabalho de forma **durável** e retentável.
 *
 * Existe para que a orquestração — artigo antes do SKU, SKU órfão não roda,
 * callback só quando houve falha — more no use case e não no adaptador do motor
 * de workflow. `step.run` vem do Inngest, e `application/` não importa framework
 * (verificado no lint); então a capacidade desce como port e o adaptador é quem
 * conhece `step`.
 *
 * O runner chega no `execute()`, não no construtor: é capacidade de escopo da
 * **run**, não do grafo. O construtor recebe o que vive tanto quanto o processo;
 * o `execute()`, o que vive tanto quanto a execução.
 *
 * Ver specs/001-integracao-produtos-precos/plan.md, ADR-001.
 */

export interface StepFailure {
  /** Código de erro de domínio (`CoreIndisponivelError.code` etc.). */
  readonly code: string
  readonly mensagem: string
}

export type StepOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: StepFailure }

/**
 * Descrição de uma espera por sinal externo, no vocabulário da aplicação.
 *
 * Nomeia **o que** se espera e **como correlacionar**, não como o motor faz. O
 * adaptador traduz para `step.waitForEvent` — `correlacaoPor: 'vendaId'` vira
 * `match: 'data.vendaId'`. Se amanhã a espera for uma fila ou um webhook com
 * long-polling, o use case não muda.
 */
export interface EsperaExterna {
  /**
   * Nome do sinal aguardado. É contrato com quem publica, então mora onde a
   * espera acontece (o use case) e não no adaptador — ver ADR-010.
   */
  readonly sinal: string
  /**
   * Campo do payload que precisa ter o mesmo valor nesta run e no sinal. Sem
   * ele, o retorno de uma venda acordaria a run de outra.
   */
  readonly correlacaoPor: string
  /** Prazo máximo, no formato do `ms` (`'30s'`, `'15m'`, `'24h'`). */
  readonly prazo: string
}

export interface StepRunner {
  /**
   * Passo cuja falha aborta o fluxo. Use quando não há como seguir sem ele —
   * validação do payload, envio do callback.
   *
   * @param id identificador estável, derivado de chave de negócio. O motor
   *   memoiza por ele: id instável reexecuta o passo e repete o efeito.
   */
  run<T>(id: string, fn: () => Promise<T>): Promise<T>

  /**
   * Passo cuja falha é **dado de negócio**: devolve a falha em vez de lançar,
   * para o laço seguir e o relatório acumular. As retentativas ainda acontecem
   * dentro do passo; o que se recebe aqui é o veredito final.
   */
  tryRun<T>(id: string, fn: () => Promise<T>): Promise<StepOutcome<T>>

  /**
   * Suspende a execução até um sinal externo correlacionado chegar, ou até o
   * prazo esgotar — e devolve `null` neste caso.
   *
   * Não é `sleep` num laço: entre a suspensão e o sinal, nenhum processo desta
   * aplicação fica ocupado. A run é retomada do ponto exato pelo motor, com os
   * passos anteriores memoizados, mesmo que o container tenha sido reiniciado no
   * meio da espera.
   *
   * `null` é resultado legítimo e precisa ser tratado: o autorizador fiscal que
   * nunca respondeu não é exceção, é o cenário de contingência.
   */
  waitFor<T>(id: string, espera: EsperaExterna): Promise<T | null>
}
