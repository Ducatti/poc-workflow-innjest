import type { NotaFiscal } from '../../domain/entities/nota-fiscal.js'
import type { Venda } from '../../domain/entities/venda.js'

/**
 * Port: persistir a venda e o documento fiscal dela.
 *
 * Os dois métodos são **idempotentes por chave de negócio** (`vendaId`), e isso
 * é requisito, não conveniência: um passo do motor pode reexecutar dentro da
 * mesma tentativa, e um `INSERT` puro devolveria violação de chave primária —
 * que o motor leria como falha e retentaria mais três vezes.
 *
 * Falha de infraestrutura sobe como `BancoIndisponivelError`, que a política de
 * retry trata como transitória. É o adaptador que traduz o erro do driver; o use
 * case não sabe o que é um `ECONNRESET` do Postgres.
 */
export interface VendaRepository {
  /** Grava venda, itens e pagamentos numa transação. Regrava se já existir. */
  salvar(venda: Venda): Promise<void>

  /** Grava o veredito do autorizador. Regrava se já existir. */
  registrarNotaFiscal(nota: NotaFiscal): Promise<void>
}
