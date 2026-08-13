import type {
  BaixarEstoqueInput,
  EstoqueRepository,
} from '../../application/ports/estoque.repository.js'
import type { BaixaEstoque } from '../../domain/entities/estoque.js'
import {
  EstoqueInsuficienteError,
  SkuSemEstoqueError,
} from '../../domain/errors/domain.errors.js'
import type { Banco } from './postgres.pool.js'

interface LinhaSaldo {
  quantidade: string
}

interface LinhaMovimento {
  quantidade: string
  saldo_apos: string
}

/** Casas decimais de `NUMERIC(14,4)` — o mesmo do schema. */
const CASAS_QUANTIDADE = 4

/**
 * `NUMERIC` do Postgres chega como string no driver, de propósito: converter
 * para `double` no driver perderia precisão em silêncio. Quem lê converte, e
 * quem soma arredonda na casa que a coluna declara.
 */
function numero(valor: string): number {
  return Number(valor)
}

function arredondarQuantidade(valor: number): number {
  const fator = 10 ** CASAS_QUANTIDADE
  return Math.round(valor * fator) / fator
}

/**
 * Baixa de estoque, uma vez só por item de venda.
 *
 * A idempotência não vem do motor de workflow. O passo é memoizado **entre**
 * requisições, mas dentro de uma tentativa a função pode rodar de novo: se o
 * `UPDATE` efetivou e a conexão caiu antes da resposta, o motor retenta e
 * subtrai duas vezes o mesmo item. É o tipo de defeito que aparece uma vez a
 * cada mil vendas e some com mercadoria sem deixar rastro.
 *
 * A defesa é a tabela `estoque_movimento`, cuja chave primária
 * `(venda_id, numero_item)` **é** a identidade do movimento. A primeira coisa
 * que este método faz é perguntar se aquele movimento já existe; se existe,
 * devolve o saldo gravado e não toca em nada.
 *
 * O `SELECT ... FOR UPDATE` resolve o outro lado: duas vendas do mesmo SKU ao
 * mesmo tempo. Sem o lock, as duas leem o mesmo saldo e as duas se acham
 * autorizadas a vender a última peça.
 */
export class EstoquePostgresRepository implements EstoqueRepository {
  constructor(private readonly banco: Banco) {}

  async baixar(input: BaixarEstoqueInput): Promise<BaixaEstoque> {
    const { sku, quantidade, vendaId, numeroItem } = input

    return this.banco.transacao(async tx => {
      const movimentos = await tx.query<LinhaMovimento>(
        `SELECT quantidade, saldo_apos FROM estoque_movimento
         WHERE venda_id = $1 AND numero_item = $2`,
        [vendaId, numeroItem]
      )

      if (movimentos.length > 0) {
        const aplicada = numero(movimentos[0].quantidade)
        const saldoAtual = numero(movimentos[0].saldo_apos)

        return {
          sku,
          numeroItem,
          quantidade: aplicada,
          saldoAnterior: arredondarQuantidade(saldoAtual + aplicada),
          saldoAtual,
          jaAplicada: true,
        }
      }

      const saldos = await tx.query<LinhaSaldo>(
        'SELECT quantidade FROM estoque WHERE sku = $1 FOR UPDATE',
        [sku]
      )

      if (saldos.length === 0) {
        throw new SkuSemEstoqueError(sku)
      }

      const saldoAnterior = numero(saldos[0].quantidade)
      if (saldoAnterior < quantidade) {
        throw new EstoqueInsuficienteError(sku, quantidade, saldoAnterior)
      }

      const atualizados = await tx.query<LinhaSaldo>(
        `UPDATE estoque SET quantidade = quantidade - $2, atualizado_em = now()
         WHERE sku = $1
         RETURNING quantidade`,
        [sku, quantidade]
      )

      const saldoAtual = numero(atualizados[0].quantidade)

      await tx.query(
        `INSERT INTO estoque_movimento (
           venda_id, numero_item, sku, quantidade, saldo_apos
         ) VALUES ($1,$2,$3,$4,$5)`,
        [vendaId, numeroItem, sku, quantidade, saldoAtual]
      )

      return {
        sku,
        numeroItem,
        quantidade,
        saldoAnterior,
        saldoAtual,
        jaAplicada: false,
      }
    })
  }
}
