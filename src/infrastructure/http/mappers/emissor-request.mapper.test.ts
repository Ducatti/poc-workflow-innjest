import { describe, expect, it } from 'vitest'
import { createVenda, FORMAS_PAGAMENTO } from '../../../domain/entities/venda.js'
import { comVenda, VENDA_COMPLETA, VENDA_MINIMA } from '../../../test/payloads.js'
import {
  paraEmissaoRequest,
  TIPO_PAGAMENTO_NFE,
} from './emissor-request.mapper.js'

const RETORNO_URL = 'http://app:3000/integracoes/vendas/nota-fiscal'

describe('paraEmissaoRequest', () => {
  it('leva a venda com os totais derivados e a URL de retorno', () => {
    const request = paraEmissaoRequest(createVenda(VENDA_COMPLETA), RETORNO_URL)

    expect(request).toMatchObject({
      Venda_Id: 'VENDA-2026-0001',
      Loja_Id: 'LOJA-SP-01',
      Pdv_Id: 'PDV-03',
      RetornoUrl: RETORNO_URL,
      ValorBruto: 179.7,
      ValorDesconto: 9.9,
      ValorTotal: 169.8,
    })
  })

  it('cada item leva o total já calculado — o emissor não recalcula', () => {
    const request = paraEmissaoRequest(createVenda(VENDA_COMPLETA), RETORNO_URL)

    expect(request.Itens[0]).toMatchObject({
      NumeroItem: 1,
      Sku: 'SKU-001-PRETO-M',
      Quantidade: 2,
      ValorUnitario: 79.9,
      ValorDesconto: 9.9,
      ValorTotal: 149.9,
      Ncm: '61091000',
      Cfop: '5102',
    })
  })

  it.each(FORMAS_PAGAMENTO)('traduz a forma %s para o tPag da NFe', forma => {
    // O domínio fala CREDITO, o layout fiscal fala 03. Nenhum dos dois
    // vocabulários deve vazar para o outro.
    const venda = createVenda(
      comVenda({ Pagamentos: [{ Forma: forma, Valor: 169.8 }] })
    )

    const request = paraEmissaoRequest(venda, RETORNO_URL)

    expect(request.Pagamentos[0]).toMatchObject({
      TipoPagamento: TIPO_PAGAMENTO_NFE[forma],
      Forma: forma,
      Valor: 169.8,
    })
  })

  it('os códigos de tPag são os do layout 4.00', () => {
    expect(TIPO_PAGAMENTO_NFE).toEqual({
      DINHEIRO: '01',
      CHEQUE: '02',
      CREDITO: '03',
      DEBITO: '04',
      VALE: '05',
      PIX: '17',
      OUTRO: '99',
    })
  })

  it('campo opcional ausente é omitido, não enviado como null', () => {
    // Mandar `null` onde o cliente não mandou nada é inventar dado.
    const request = paraEmissaoRequest(createVenda(VENDA_MINIMA), RETORNO_URL)

    expect(request).not.toHaveProperty('Cliente')
    expect(request).not.toHaveProperty('Observacao')
    expect(request.Itens[0]).not.toHaveProperty('Ncm')
    expect(request.Pagamentos[0]).not.toHaveProperty('Parcelas')
  })

  it('consumidor identificado leva o grupo do destinatário', () => {
    const request = paraEmissaoRequest(createVenda(VENDA_COMPLETA), RETORNO_URL)

    expect(request.Cliente).toEqual({
      Documento: '34475634008',
      Nome: 'Consumidor',
    })
  })

  it('Cliente só com campos vazios não vira grupo vazio no documento', () => {
    const venda = createVenda(comVenda({ Cliente: { Nome: '  ' } }))

    expect(paraEmissaoRequest(venda, RETORNO_URL)).not.toHaveProperty('Cliente')
  })
})
