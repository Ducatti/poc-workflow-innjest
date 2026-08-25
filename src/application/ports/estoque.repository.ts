import type { BaixaEstoque } from '../../domain/entities/estoque.js'

export interface BaixarEstoqueInput {
  readonly sku: string
  readonly quantidade: number
  /** Identidade do movimento, junto com `numeroItem`: é o que impede baixa dupla. */
  readonly vendaId: string
  readonly numeroItem: number
}

/**
 * Port: baixar estoque, uma vez só por item de venda.
 *
 * A idempotência é do adaptador e não do use case porque só quem fala com o
 * banco consegue decidir "subtrair e registrar o movimento" atomicamente. Um
 * `SELECT saldo` seguido de `UPDATE` no use case perderia a corrida com outra
 * venda do mesmo SKU.
 *
 * Erros esperados, todos de domínio:
 *
 * | Situação | Erro | Retenta? |
 * |---|---|---|
 * | SKU fora do controle de estoque | `SkuSemEstoqueError` | não |
 * | Saldo menor que o vendido | `EstoqueInsuficienteError` | não |
 * | Banco fora do ar | `BancoIndisponivelError` | sim |
 */
export interface EstoqueRepository {
  baixar(input: BaixarEstoqueInput): Promise<BaixaEstoque>
}
