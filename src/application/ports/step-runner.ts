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
}
