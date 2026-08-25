import { describe, expect, it } from 'vitest'
import { comNota, NOTA_AUTORIZADA, NOTA_REJEITADA } from '../../test/payloads.js'
import { NotaFiscalInvalidaError } from '../errors/domain.errors.js'
import {
  createNotaFiscal,
  foiAutorizada,
  resumoDaNota,
  STATUS_NOTA_FISCAL,
} from './nota-fiscal.js'

describe('createNotaFiscal — autorizada', () => {
  it('traduz o retorno do autorizador para a entidade', () => {
    const nota = createNotaFiscal(NOTA_AUTORIZADA)

    expect(nota.vendaId).toBe('VENDA-2026-0001')
    expect(nota.status).toBe('AUTORIZADA')
    expect(nota.chaveAcesso).toBe(
      '35260607870440001110650300000000021000001943'
    )
    expect(nota.protocolo).toBe('135260000123456')
    expect(nota.motivo).toBeNull()
    expect(nota.opcionais).toMatchObject({ modelo: 65, serie: 30, numero: 2 })
    expect(foiAutorizada(nota)).toBe(true)
  })

  it('INV-N03: sem chave de acesso é recusada', () => {
    // Baixar estoque em cima de um documento que não existe é o pior estado
    // possível deste workflow — e é exatamente o que esta invariante impede.
    expect(() => createNotaFiscal(comNota({ ChaveAcesso: null }))).toThrow(
      /ChaveAcesso é obrigatória quando a nota está AUTORIZADA/
    )
  })

  it('INV-N04: sem protocolo é recusada', () => {
    expect(() => createNotaFiscal(comNota({ Protocolo: '  ' }))).toThrow(
      /Protocolo é obrigatório quando a nota está AUTORIZADA/
    )
  })

  it.each(['123', '3526060787044000111065030000000002100000194', 'abc'])(
    'INV-N06: chave "%s" não tem 44 dígitos',
    chave => {
      expect(() => createNotaFiscal(comNota({ ChaveAcesso: chave }))).toThrow(
        /ChaveAcesso deve ter 44 dígitos numéricos/
      )
    }
  )

  it('repassa o XML sem interpretar', () => {
    const nota = createNotaFiscal(comNota({ Xml: '<nfeProc>...</nfeProc>' }))

    expect(nota.opcionais.xml).toBe('<nfeProc>...</nfeProc>')
  })

  it('XML em branco é ausente, não string vazia persistida', () => {
    const nota = createNotaFiscal(comNota({ Xml: '   ' }))

    expect(nota.opcionais.xml).toBeUndefined()
  })
})

describe('createNotaFiscal — rejeitada', () => {
  it('aceita rejeição sem chave nem protocolo — não há documento', () => {
    const nota = createNotaFiscal(NOTA_REJEITADA)

    expect(nota.status).toBe('REJEITADA')
    expect(nota.chaveAcesso).toBeNull()
    expect(nota.motivo).toContain('Duplicidade')
    expect(foiAutorizada(nota)).toBe(false)
  })

  it('INV-N05: sem motivo é recusada', () => {
    // Sem motivo, o relatório diria só "rejeitada" e o operador do PDV não
    // teria o que corrigir.
    expect(() =>
      createNotaFiscal(comNota({ Status: 'REJEITADA', Motivo: null }, NOTA_REJEITADA))
    ).toThrow(/Motivo é obrigatório quando a nota está REJEITADA/)
  })
})

describe('createNotaFiscal — invariantes gerais', () => {
  it('INV-N01: Venda_Id ausente é recusado', () => {
    expect(() => createNotaFiscal(comNota({ Venda_Id: ' ' }))).toThrow(
      /Venda_Id é obrigatório/
    )
  })

  it('INV-N02: status desconhecido é recusado', () => {
    expect(() => createNotaFiscal(comNota({ Status: 'PENDENTE' }))).toThrow(
      /Status deve ser um de: AUTORIZADA, REJEITADA/
    )
  })

  it.each(STATUS_NOTA_FISCAL)('normaliza o status "%s" em minúscula', status => {
    const base = status === 'AUTORIZADA' ? NOTA_AUTORIZADA : NOTA_REJEITADA
    const nota = createNotaFiscal(comNota({ Status: status.toLowerCase() }, base))

    expect(nota.status).toBe(status)
  })

  it('INV-N07: modelo fora de 55/65 é recusado', () => {
    expect(() => createNotaFiscal(comNota({ Modelo: 99 }))).toThrow(
      /Modelo deve ser um de: 55, 65/
    )
  })

  it('INV-N08: número negativo é recusado', () => {
    expect(() => createNotaFiscal(comNota({ Numero: -1 }))).toThrow(
      /Numero deve ser um inteiro não negativo/
    )
  })

  it('INV-N09: AutorizadaEm precisa ser data ISO', () => {
    expect(() => createNotaFiscal(comNota({ AutorizadaEm: '12/08/2026' }))).toThrow(
      /AutorizadaEm deve ser uma data ISO válida/
    )
  })

  it('o erro carrega a chave da venda e o code', () => {
    try {
      createNotaFiscal(comNota({ Status: 'PENDENTE' }))
      expect.unreachable('deveria ter lançado')
    } catch (erro) {
      expect(erro).toBeInstanceOf(NotaFiscalInvalidaError)
      expect((erro as NotaFiscalInvalidaError).chave).toBe('VENDA-2026-0001')
      expect((erro as NotaFiscalInvalidaError).code).toBe('NOTA_FISCAL_INVALIDA')
    }
  })
})

describe('resumoDaNota', () => {
  it('autorizada mostra chave e protocolo — é o que se procura na UI', () => {
    expect(resumoDaNota(createNotaFiscal(NOTA_AUTORIZADA))).toBe(
      'AUTORIZADA chave=35260607870440001110650300000000021000001943 ' +
        'protocolo=135260000123456'
    )
  })

  it('rejeitada mostra o cStat e o motivo', () => {
    expect(resumoDaNota(createNotaFiscal(NOTA_REJEITADA))).toBe(
      'REJEITADA 539 Duplicidade de NF-e com diferença na chave de acesso'
    )
  })
})
