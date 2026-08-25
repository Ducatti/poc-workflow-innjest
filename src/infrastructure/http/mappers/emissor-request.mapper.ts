import type { FormaPagamento, Venda } from '../../../domain/entities/venda.js'
import { semUndefined } from '../../../domain/validation/campos.js'

/**
 * Entidade → corpo esperado pelo emissor de documento fiscal.
 *
 * Isolado pelo mesmo motivo do [core-request.mapper](core-request.mapper.ts): o
 * formato é **presumido** (premissas P-10 a P-12 da spec 002). Se a premissa
 * cair, o conserto é aqui e no gateway, não espalhado pelo workflow.
 *
 * A tradução que este mapper de fato faz — e que não é cosmética — é a forma de
 * pagamento para o `tPag` da NFe. O domínio fala `CREDITO`; o layout fiscal fala
 * `03`. Nenhum dos dois vocabulários deve vazar para o outro.
 */

/** `tPag` do layout da NFe 4.00 (grupo `pag/detPag`). */
export const TIPO_PAGAMENTO_NFE: Readonly<Record<FormaPagamento, string>> = {
  DINHEIRO: '01',
  CHEQUE: '02',
  CREDITO: '03',
  DEBITO: '04',
  VALE: '05',
  PIX: '17',
  OUTRO: '99',
}

export interface EmissaoRequest {
  Venda_Id: string
  Loja_Id: string
  Pdv_Id: string
  EmitidaEm: string
  RetornoUrl: string
  ValorTotal: number
  Itens: ItemEmissaoRequest[]
  Pagamentos: PagamentoEmissaoRequest[]
  [campo: string]: unknown
}

export interface ItemEmissaoRequest {
  NumeroItem: number
  Sku: string
  Descricao: string
  Quantidade: number
  ValorUnitario: number
  ValorDesconto: number
  ValorTotal: number
  [campo: string]: unknown
}

export interface PagamentoEmissaoRequest {
  /** Código do layout fiscal, não o nome do domínio. */
  TipoPagamento: string
  Forma: FormaPagamento
  Valor: number
  [campo: string]: unknown
}

export function paraEmissaoRequest(
  venda: Venda,
  retornoUrl: string
): EmissaoRequest {
  const { opcionais } = venda

  return {
    Venda_Id: venda.vendaId,
    Loja_Id: venda.lojaId,
    Pdv_Id: venda.pdvId,
    EmitidaEm: venda.emitidaEm,
    // Vai no corpo, não configurado no emissor: subir uma segunda instância não
    // deve exigir alteração no serviço fiscal.
    RetornoUrl: retornoUrl,
    ValorBruto: venda.valorBruto,
    ValorDesconto: venda.valorDesconto,
    ValorTotal: venda.valorTotal,
    Itens: venda.itens.map(item => ({
      NumeroItem: item.numeroItem,
      Sku: item.sku,
      Artigo_Sku: item.artigoSku,
      Descricao: item.descricao,
      Quantidade: item.quantidade,
      ValorUnitario: item.valorUnitario,
      ValorDesconto: item.valorDesconto,
      ValorTotal: item.valorTotal,
      ...semUndefined({
        Ncm: item.opcionais.ncm,
        Cfop: item.opcionais.cfop,
        UnidadeComercial: item.opcionais.unidadeComercial,
        CodigoEAN: item.opcionais.codigoEan,
      }),
    })),
    Pagamentos: venda.pagamentos.map(pagamento => ({
      TipoPagamento: TIPO_PAGAMENTO_NFE[pagamento.forma],
      Forma: pagamento.forma,
      Valor: pagamento.valor,
      ...semUndefined({
        Parcelas: pagamento.opcionais.parcelas,
        Autorizacao: pagamento.opcionais.autorizacao,
        Bandeira: pagamento.opcionais.bandeira,
      }),
    })),
    ...semUndefined({
      // Consumidor não identificado é o caso normal na NFC-e: o grupo `dest`
      // simplesmente não vai, em vez de ir com campos vazios.
      Cliente: opcionais.cliente
        ? semUndefined({
            Documento: opcionais.cliente.documento,
            Nome: opcionais.cliente.nome,
          })
        : undefined,
      Observacao: opcionais.observacao,
    }),
  }
}
