import { describe, expect, it } from 'vitest'
import {
  dataOpcional,
  ehDataIso,
  ehUrlHttp,
  exigirDataIso,
  exigirInteiroEntre,
  exigirNumeroPositivo,
  exigirTexto,
  limitarTamanho,
  limpar,
  numeroNaoNegativoOpcional,
  numeroPositivoOpcional,
  semUndefined,
  type Lancar,
} from './campos.js'

const lancar: Lancar = mensagem => {
  throw new Error(mensagem)
}

describe('limpar', () => {
  it.each([
    ['  a  ', 'a'],
    ['', undefined],
    ['   ', undefined],
    [null, undefined],
    [undefined, undefined],
  ])('limpar(%o) === %o', (entrada, esperado) => {
    expect(limpar(entrada)).toBe(esperado)
  })
})

describe('exigirTexto', () => {
  it('devolve o texto limpo', () => {
    expect(exigirTexto(' x ', 'campo', lancar)).toBe('x')
  })

  it('lança quando ausente', () => {
    expect(() => exigirTexto('', 'campo', lancar)).toThrow(
      'campo é obrigatório'
    )
  })
})

describe('limitarTamanho', () => {
  it('devolve o valor quando cabe', () => {
    expect(limitarTamanho('abc', 'campo', 3, lancar)).toBe('abc')
  })

  it('lança quando excede', () => {
    expect(() => limitarTamanho('abcd', 'campo', 3, lancar)).toThrow(
      'campo deve ter no máximo 3 caracteres'
    )
  })
})

describe('ehDataIso', () => {
  it.each(['2026-07-20', '2026-07-20T00:00:00', '2026-07-20T00:00:00.000Z'])(
    'aceita %s',
    valor => {
      expect(ehDataIso(valor)).toBe(true)
    }
  )

  it.each([
    '20/07/2026',
    '2026-7-20',
    'ontem',
    // Sem a guarda de shape, Date.parse aceitaria algo assim em vez de recusar
    '61091000',
    '2026-13-45',
  ])('recusa %s', valor => {
    expect(ehDataIso(valor)).toBe(false)
  })
})

describe('dataOpcional', () => {
  it('preserva null como valor explícito', () => {
    expect(dataOpcional(null, 'campo', lancar)).toBeNull()
  })

  it('devolve undefined para ausente e vazio', () => {
    expect(dataOpcional(undefined, 'campo', lancar)).toBeUndefined()
    expect(dataOpcional('  ', 'campo', lancar)).toBeUndefined()
  })

  it('lança para data malformada', () => {
    expect(() => dataOpcional('xx', 'campo', lancar)).toThrow(
      'campo deve ser uma data ISO válida'
    )
  })
})

describe('exigirDataIso', () => {
  it('devolve a data', () => {
    expect(exigirDataIso('2026-01-01', 'campo', lancar)).toBe('2026-01-01')
  })

  it('lança para ausente', () => {
    expect(() => exigirDataIso('', 'campo', lancar)).toThrow(
      'campo é obrigatório'
    )
  })

  it('lança para malformada', () => {
    expect(() => exigirDataIso('xx', 'campo', lancar)).toThrow(
      'campo deve ser uma data ISO válida'
    )
  })
})

describe('numeroNaoNegativoOpcional', () => {
  it.each([0, 1.5, 100])('aceita %s', valor => {
    expect(numeroNaoNegativoOpcional(valor, 'campo', lancar)).toBe(valor)
  })

  it.each([null, undefined])('devolve undefined para %o', valor => {
    expect(numeroNaoNegativoOpcional(valor, 'campo', lancar)).toBeUndefined()
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('recusa %s', valor => {
    expect(() => numeroNaoNegativoOpcional(valor, 'campo', lancar)).toThrow(
      'campo deve ser um número não negativo'
    )
  })
})

describe('exigirNumeroPositivo', () => {
  it('aceita positivo', () => {
    expect(exigirNumeroPositivo(0.01, 'campo', lancar)).toBe(0.01)
  })

  it('lança para ausente', () => {
    expect(() => exigirNumeroPositivo(undefined, 'campo', lancar)).toThrow(
      'campo é obrigatório'
    )
  })

  it.each([0, -1, Number.NaN])('recusa %s', valor => {
    expect(() => exigirNumeroPositivo(valor, 'campo', lancar)).toThrow(
      'campo deve ser maior que zero'
    )
  })
})

describe('numeroPositivoOpcional', () => {
  it('devolve undefined para ausente', () => {
    expect(numeroPositivoOpcional(undefined, 'campo', lancar)).toBeUndefined()
    expect(numeroPositivoOpcional(null, 'campo', lancar)).toBeUndefined()
  })

  it('recusa zero', () => {
    expect(() => numeroPositivoOpcional(0, 'campo', lancar)).toThrow(
      'campo deve ser maior que zero'
    )
  })
})

describe('exigirInteiroEntre', () => {
  it.each([0, 4, 8])('aceita %s no intervalo 0..8', valor => {
    expect(exigirInteiroEntre(valor, 'campo', 0, 8, lancar)).toBe(valor)
  })

  it.each([-1, 9, 1.5, null, undefined, Number.NaN])('recusa %o', valor => {
    expect(() => exigirInteiroEntre(valor, 'campo', 0, 8, lancar)).toThrow(
      'campo deve ser um inteiro entre 0 e 8'
    )
  })
})

describe('ehUrlHttp', () => {
  it.each(['http://x.com', 'https://x.com/a.jpg?q=1'])('aceita %s', valor => {
    expect(ehUrlHttp(valor)).toBe(true)
  })

  it.each(['ftp://x.com', '/relativa.jpg', 'x.com', ''])(
    'recusa %s',
    valor => {
      expect(ehUrlHttp(valor)).toBe(false)
    }
  )
})

describe('semUndefined', () => {
  it('remove as chaves undefined, preservando null e falsy', () => {
    expect(
      semUndefined({ a: 1, b: undefined, c: null, d: 0, e: '' })
    ).toEqual({ a: 1, c: null, d: 0, e: '' })
  })

  it('a diferença importa: `in` distingue ausente de undefined', () => {
    const limpo = semUndefined({ a: undefined as number | undefined })

    expect('a' in limpo).toBe(false)
  })
})
