/**
 * Movimento de estoque de uma venda.
 *
 * Dado plano, como as demais entidades: atravessa a serialização de um passo
 * durável (ADR-008).
 *
 * `jaAplicada` é o que torna a baixa segura sob retentativa. Um passo do motor é
 * memoizado entre requisições, mas **dentro** de uma tentativa a função pode
 * rodar de novo — se o `UPDATE` já tinha efetivado e a conexão caiu antes da
 * resposta, uma segunda tentativa subtrairia o mesmo item duas vezes. A
 * identidade do movimento (`vendaId` + `numeroItem`) é o que o adaptador usa
 * para reconhecer a repetição e devolver o saldo que já existe.
 */

export interface SaldoEstoque {
  readonly sku: string
  readonly quantidade: number
}

export interface BaixaEstoque {
  readonly sku: string
  readonly numeroItem: number
  readonly quantidade: number
  readonly saldoAnterior: number
  readonly saldoAtual: number
  /** `true` quando o movimento já estava registrado e nada foi subtraído agora. */
  readonly jaAplicada: boolean
}
