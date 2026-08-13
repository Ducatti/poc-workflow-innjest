import type { VendaRepository } from '../../application/ports/venda.repository.js'
import type { NotaFiscal } from '../../domain/entities/nota-fiscal.js'
import type { Venda } from '../../domain/entities/venda.js'
import type { Banco, Consulta } from './postgres.pool.js'

/**
 * Persistência da venda em SQL puro.
 *
 * Os dois métodos são idempotentes por `venda_id`, e é isso que permite ao motor
 * reexecutar o passo sem transformar "já gravei" em erro de chave duplicada.
 * `salvar` regrava a venda inteira: apaga itens e pagamentos antes de inserir,
 * em vez de tentar reconciliar linha a linha. Uma venda é imutável depois de
 * emitida — se o payload mudou entre as tentativas, a versão boa é a última.
 *
 * Tudo numa transação: uma venda com metade dos itens é pior do que uma venda
 * ausente, porque o total do cabeçalho passaria a mentir.
 */
export class VendaPostgresRepository implements VendaRepository {
  constructor(private readonly banco: Banco) {}

  async salvar(venda: Venda): Promise<void> {
    await this.banco.transacao(async tx => {
      await tx.query(
        `INSERT INTO venda (
           venda_id, loja_id, pdv_id, emitida_em,
           valor_bruto, valor_desconto, valor_total,
           cliente_documento, cliente_nome, observacao
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (venda_id) DO UPDATE SET
           loja_id           = EXCLUDED.loja_id,
           pdv_id            = EXCLUDED.pdv_id,
           emitida_em        = EXCLUDED.emitida_em,
           valor_bruto       = EXCLUDED.valor_bruto,
           valor_desconto    = EXCLUDED.valor_desconto,
           valor_total       = EXCLUDED.valor_total,
           cliente_documento = EXCLUDED.cliente_documento,
           cliente_nome      = EXCLUDED.cliente_nome,
           observacao        = EXCLUDED.observacao`,
        [
          venda.vendaId,
          venda.lojaId,
          venda.pdvId,
          venda.emitidaEm,
          venda.valorBruto,
          venda.valorDesconto,
          venda.valorTotal,
          venda.opcionais.cliente?.documento ?? null,
          venda.opcionais.cliente?.nome ?? null,
          venda.opcionais.observacao ?? null,
        ]
      )

      await this.regravarItens(tx, venda)
      await this.regravarPagamentos(tx, venda)
    })
  }

  async registrarNotaFiscal(nota: NotaFiscal): Promise<void> {
    await this.banco.query(
      `INSERT INTO nota_fiscal (
         venda_id, status, chave_acesso, protocolo, motivo,
         modelo, serie, numero, autorizada_em, codigo_status,
         qr_code, url_consulta, xml
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (venda_id) DO UPDATE SET
         status        = EXCLUDED.status,
         chave_acesso  = EXCLUDED.chave_acesso,
         protocolo     = EXCLUDED.protocolo,
         motivo        = EXCLUDED.motivo,
         modelo        = EXCLUDED.modelo,
         serie         = EXCLUDED.serie,
         numero        = EXCLUDED.numero,
         autorizada_em = EXCLUDED.autorizada_em,
         codigo_status = EXCLUDED.codigo_status,
         qr_code       = EXCLUDED.qr_code,
         url_consulta  = EXCLUDED.url_consulta,
         xml           = EXCLUDED.xml`,
      [
        nota.vendaId,
        nota.status,
        nota.chaveAcesso,
        nota.protocolo,
        nota.motivo,
        nota.opcionais.modelo ?? null,
        nota.opcionais.serie ?? null,
        nota.opcionais.numero ?? null,
        nota.opcionais.autorizadaEm ?? null,
        nota.opcionais.codigoStatus ?? null,
        nota.opcionais.qrCode ?? null,
        nota.opcionais.urlConsulta ?? null,
        nota.opcionais.xml ?? null,
      ]
    )
  }

  private async regravarItens(tx: Consulta, venda: Venda): Promise<void> {
    await tx.query('DELETE FROM venda_item WHERE venda_id = $1', [venda.vendaId])

    for (const item of venda.itens) {
      await tx.query(
        `INSERT INTO venda_item (
           venda_id, numero_item, sku, artigo_sku, descricao,
           quantidade, valor_unitario, valor_desconto, valor_total,
           ncm, cfop, unidade_comercial, codigo_ean
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          venda.vendaId,
          item.numeroItem,
          item.sku,
          item.artigoSku,
          item.descricao,
          item.quantidade,
          item.valorUnitario,
          item.valorDesconto,
          item.valorTotal,
          item.opcionais.ncm ?? null,
          item.opcionais.cfop ?? null,
          item.opcionais.unidadeComercial ?? null,
          item.opcionais.codigoEan ?? null,
        ]
      )
    }
  }

  private async regravarPagamentos(tx: Consulta, venda: Venda): Promise<void> {
    await tx.query('DELETE FROM venda_pagamento WHERE venda_id = $1', [
      venda.vendaId,
    ])

    for (const [sequencia, pagamento] of venda.pagamentos.entries()) {
      await tx.query(
        `INSERT INTO venda_pagamento (
           venda_id, sequencia, forma, valor, parcelas, autorizacao, bandeira
         ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          venda.vendaId,
          sequencia,
          pagamento.forma,
          pagamento.valor,
          pagamento.opcionais.parcelas ?? null,
          pagamento.opcionais.autorizacao ?? null,
          pagamento.opcionais.bandeira ?? null,
        ]
      )
    }
  }
}
