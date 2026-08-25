import { describe, expect, it } from 'vitest'
import { comVenda, VENDA_COMPLETA, VENDA_MINIMA } from '../../test/payloads.js'
import { VendaInvalidaError } from '../errors/domain.errors.js'
import {
  contarEtapasDaVenda,
  createVenda,
  FORMAS_PAGAMENTO,
  type CreateItemVendaInput,
  type CreatePagamentoVendaInput,
} from './venda.js'

/**
 * Uma invariante por caso, com os fixtures como base. Diferente do lote de
 * produtos, a venda falha **inteira** na primeira violação: não há relatório de
 * "metade da venda aceita".
 */
function esperarRecusa(patch: Partial<Parameters<typeof comVenda>[0]>) {
  return expect(() => createVenda(comVenda(patch)))
}

/**
 * Monta uma venda com os itens dados e o pagamento que **fecha** com eles, para
 * que a INV-V19 não mascare a invariante que o caso quer exercitar.
 */
function comItens(...itens: Partial<CreateItemVendaInput>[]) {
  const completos = itens.map((item, i) => ({
    NumeroItem: i + 1,
    Sku: `SKU-${i}`,
    Artigo_Sku: 'ARTIGO',
    Descricao: 'Item',
    Quantidade: 1,
    ValorUnitario: 10,
    ...item,
  }))

  const total = completos.reduce(
    (soma, item) =>
      Math.round(
        (soma + item.Quantidade * item.ValorUnitario - (item.ValorDesconto ?? 0)) *
          100
      ) / 100,
    0
  )

  return comVenda({
    Itens: completos,
    Pagamentos: [{ Forma: 'DINHEIRO', Valor: total }],
  })
}

describe('createVenda — caminho feliz', () => {
  it('traduz o cupom do PDV para a entidade', () => {
    const venda = createVenda(VENDA_COMPLETA)

    expect(venda.vendaId).toBe('VENDA-2026-0001')
    expect(venda.lojaId).toBe('LOJA-SP-01')
    expect(venda.pdvId).toBe('PDV-03')
    expect(venda.itens).toHaveLength(2)
    expect(venda.pagamentos).toHaveLength(2)
  })

  it('deriva os totais dos itens em vez de confiar no que veio', () => {
    // 2 × 79,90 = 159,80 − 9,90 = 149,90; mais 19,90 = 169,80.
    const venda = createVenda(VENDA_COMPLETA)

    expect(venda.itens[0].valorTotal).toBe(149.9)
    expect(venda.valorBruto).toBe(179.7)
    expect(venda.valorDesconto).toBe(9.9)
    expect(venda.valorTotal).toBe(169.8)
  })

  it('aceita o cupom mínimo — o resto é de fato opcional', () => {
    const venda = createVenda(VENDA_MINIMA)

    expect(venda.itens[0].valorDesconto).toBe(0)
    expect(venda.opcionais).toEqual({})
  })

  it('normaliza a forma de pagamento para maiúscula', () => {
    const venda = createVenda(
      comVenda({ Pagamentos: [{ Forma: 'pix', Valor: 169.8 }] })
    )

    expect(venda.pagamentos[0].forma).toBe('PIX')
  })

  it('não arrasta centavo de ponto flutuante ao somar item a item', () => {
    // 0.1 + 0.2 !== 0.3 em binário. Sem arredondar o acumulado, uma venda de
    // três itens de R$ 0,10 rejeitaria pagamento de R$ 0,30.
    const venda = createVenda(
      comItens(
        { ValorUnitario: 0.1 },
        { ValorUnitario: 0.1 },
        { ValorUnitario: 0.1 }
      )
    )

    expect(venda.valorTotal).toBe(0.3)
  })

  it('Cliente vazio não vira objeto vazio — consumidor não identificado', () => {
    const venda = createVenda(comVenda({ Cliente: { Nome: '  ' } }))

    expect(venda.opcionais.cliente).toBeUndefined()
  })

  it('congela a entidade e as coleções', () => {
    const venda = createVenda(VENDA_COMPLETA)

    expect(Object.isFrozen(venda)).toBe(true)
    expect(Object.isFrozen(venda.itens)).toBe(true)
    expect(Object.isFrozen(venda.itens[0])).toBe(true)
  })
})

describe('createVenda — invariantes de cabeçalho', () => {
  it.each([
    ['INV-V01: Venda_Id ausente', { Venda_Id: '  ' }, /Venda_Id é obrigatório/],
    [
      'INV-V02: Venda_Id longo demais',
      { Venda_Id: 'V'.repeat(61) },
      /no máximo 60 caracteres/,
    ],
    ['INV-V03: Loja_Id ausente', { Loja_Id: '' }, /Loja_Id é obrigatório/],
    ['INV-V04: Pdv_Id ausente', { Pdv_Id: '' }, /Pdv_Id é obrigatório/],
    [
      'INV-V05: EmitidaEm não é ISO',
      { EmitidaEm: '12/08/2026' },
      /EmitidaEm deve ser uma data ISO válida/,
    ],
  ])('%s', (_caso, patch, mensagem) => {
    esperarRecusa(patch).toThrow(mensagem)
  })

  it('o erro carrega a chave da venda, para o relatório apontar o cupom', () => {
    try {
      createVenda(comVenda({ Loja_Id: '' }))
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect(erro).toBeInstanceOf(VendaInvalidaError)
      expect((erro as VendaInvalidaError).chave).toBe('VENDA-2026-0001')
      expect((erro as VendaInvalidaError).code).toBe('VENDA_INVALIDA')
    }
  })

  it('sem Venda_Id, a chave do erro é um marcador — não um id inventado', () => {
    try {
      createVenda(comVenda({ Venda_Id: '' }))
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect((erro as VendaInvalidaError).chave).toBe('#sem-id')
    }
  })
})

describe('createVenda — invariantes de item', () => {
  it('INV-V06: venda sem item é recusada', () => {
    esperarRecusa({ Itens: [] }).toThrow(/pelo menos um item/)
  })

  it.each([
    ['NumeroItem zero', { NumeroItem: 0 }, /NumeroItem deve ser um inteiro/],
    ['NumeroItem fracionário', { NumeroItem: 1.5 }, /NumeroItem deve ser um inteiro/],
    ['Sku ausente', { Sku: ' ' }, /Sku é obrigatório/],
    ['Artigo_Sku ausente', { Artigo_Sku: '' }, /Artigo_Sku é obrigatório/],
    ['Descricao ausente', { Descricao: '' }, /Descricao é obrigatório/],
    ['Quantidade zero', { Quantidade: 0 }, /Quantidade deve ser maior que zero/],
    ['Quantidade negativa', { Quantidade: -1 }, /Quantidade deve ser maior que zero/],
    [
      'ValorUnitario zero',
      { ValorUnitario: 0 },
      /ValorUnitario deve ser maior que zero/,
    ],
    [
      'ValorDesconto negativo',
      { ValorDesconto: -1 },
      /ValorDesconto deve ser um número não negativo/,
    ],
  ])('INV-V07 a INV-V14: %s', (_caso, patch, mensagem) => {
    expect(() => createVenda(comItens(patch))).toThrow(mensagem)
  })

  it('INV-V08: NumeroItem duplicado é recusado, não deixado para o motor', () => {
    // Dois passos com o mesmo id fariam o Inngest memoizar o segundo em
    // silêncio — baixando menos estoque do que a venda consumiu.
    const venda = comVenda({
      Itens: [
        { NumeroItem: 1, Sku: 'A', Artigo_Sku: 'X', Descricao: 'a', Quantidade: 1, ValorUnitario: 10 },
        { NumeroItem: 1, Sku: 'B', Artigo_Sku: 'X', Descricao: 'b', Quantidade: 1, ValorUnitario: 10 },
      ],
      Pagamentos: [{ Forma: 'DINHEIRO', Valor: 20 }],
    })

    expect(() => createVenda(venda)).toThrow(/NumeroItem duplicado na venda: 1/)
  })

  it('o mesmo SKU em duas linhas é legítimo — o que precisa ser único é o item', () => {
    const venda = createVenda(
      comVenda({
        Itens: [
          { NumeroItem: 1, Sku: 'A', Artigo_Sku: 'X', Descricao: 'a', Quantidade: 1, ValorUnitario: 10 },
          { NumeroItem: 2, Sku: 'A', Artigo_Sku: 'X', Descricao: 'a', Quantidade: 1, ValorUnitario: 10 },
        ],
        Pagamentos: [{ Forma: 'DINHEIRO', Valor: 20 }],
      })
    )

    expect(venda.itens.map(i => i.sku)).toEqual(['A', 'A'])
  })

  it('INV-V14: desconto maior que o bruto do item é recusado', () => {
    expect(() =>
      createVenda(comItens({ Quantidade: 1, ValorUnitario: 10, ValorDesconto: 11 }))
    ).toThrow(/ValorDesconto não pode ser maior que o valor bruto/)
  })

  it('a mensagem aponta o item pelo NumeroItem, não pela posição no array', () => {
    const venda = comVenda({
      Itens: [
        { NumeroItem: 7, Sku: '', Artigo_Sku: 'X', Descricao: 'a', Quantidade: 1, ValorUnitario: 10 },
      ],
      Pagamentos: [{ Forma: 'DINHEIRO', Valor: 10 }],
    })

    expect(() => createVenda(venda)).toThrow(/Itens\[7\]\.Sku é obrigatório/)
  })
})

describe('createVenda — invariantes de pagamento', () => {
  it('INV-V15: venda sem pagamento é recusada', () => {
    esperarRecusa({ Pagamentos: [] }).toThrow(/pelo menos uma forma de pagamento/)
  })

  it.each([
    ['Forma desconhecida', { Forma: 'BOLETO', Valor: 169.8 }],
    ['Forma vazia', { Forma: '', Valor: 169.8 }],
  ])('INV-V16: %s é recusada', (_caso, pagamento) => {
    esperarRecusa({ Pagamentos: [pagamento as CreatePagamentoVendaInput] }).toThrow(
      /Forma deve ser uma de/
    )
  })

  it.each(FORMAS_PAGAMENTO)('aceita a forma %s', forma => {
    const venda = createVenda(
      comVenda({ Pagamentos: [{ Forma: forma, Valor: 169.8 }] })
    )

    expect(venda.pagamentos[0].forma).toBe(forma)
  })

  it('INV-V17: Valor zero é recusado', () => {
    esperarRecusa({ Pagamentos: [{ Forma: 'DINHEIRO', Valor: 0 }] }).toThrow(
      /Valor deve ser maior que zero/
    )
  })

  it('INV-V18: Parcelas fracionária é recusada', () => {
    esperarRecusa({
      Pagamentos: [{ Forma: 'CREDITO', Valor: 169.8, Parcelas: 1.5 }],
    }).toThrow(/Parcelas deve ser um inteiro/)
  })

  it('INV-V19: pagamentos que não fecham com o total são recusados', () => {
    // A conferência que importa: uma venda em que o caixa não fecha com os
    // itens não pode virar documento fiscal.
    esperarRecusa({ Pagamentos: [{ Forma: 'DINHEIRO', Valor: 100 }] }).toThrow(
      /Soma dos pagamentos \(100\.00\) diverge do total da venda \(169\.80\)/
    )
  })

  it('INV-V19: um centavo de diferença é tolerado', () => {
    // O PDV calcula o troco com a própria aritmética; exigir igualdade binária
    // rejeitaria venda correta por arredondamento na origem.
    const venda = createVenda(
      comVenda({ Pagamentos: [{ Forma: 'DINHEIRO', Valor: 169.81 }] })
    )

    expect(venda.valorTotal).toBe(169.8)
  })

  it('INV-V19: dois centavos já não são', () => {
    esperarRecusa({ Pagamentos: [{ Forma: 'DINHEIRO', Valor: 169.82 }] }).toThrow(
      /diverge do total da venda/
    )
  })
})

describe('contarEtapasDaVenda', () => {
  it('conta persistência, nota e uma baixa por item', () => {
    expect(contarEtapasDaVenda(VENDA_COMPLETA)).toBe(4)
    expect(contarEtapasDaVenda(VENDA_MINIMA)).toBe(3)
  })

  it('funciona sobre payload bruto — precisa valer com a venda rejeitada', () => {
    expect(contarEtapasDaVenda(comVenda({ Itens: [] }))).toBe(2)
  })
})
