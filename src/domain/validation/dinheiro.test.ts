import { describe, expect, it } from 'vitest'
import { arredondarMoeda, equivalente, somarMoeda } from './dinheiro.js'

describe('arredondarMoeda', () => {
  it.each([
    [79.9 * 2, 159.8],
    [0.1 + 0.2, 0.3],
    [1.005, 1.01],
    [10 / 3, 3.33],
  ])('%s vira %s', (bruto, esperado) => {
    expect(arredondarMoeda(bruto)).toBe(esperado)
  })

  it('não mexe em valor que já está em duas casas', () => {
    expect(arredondarMoeda(169.8)).toBe(169.8)
  })
})

describe('somarMoeda', () => {
  it('arredonda o acumulado, não só o total', () => {
    // Somando cru, dez parcelas de 0,1 dão 0.9999999999999999 e a comparação
    // com 1 falha — que é o defeito que este helper existe para evitar.
    expect(somarMoeda(Array.from({ length: 10 }, () => 0.1))).toBe(1)
  })

  it('lista vazia é zero', () => {
    expect(somarMoeda([])).toBe(0)
  })
})

describe('equivalente', () => {
  it('tolera um centavo por default — o PDV arredonda por conta própria', () => {
    expect(equivalente(169.8, 169.81)).toBe(true)
    expect(equivalente(169.8, 169.79)).toBe(true)
  })

  it('dois centavos já não são equivalentes', () => {
    expect(equivalente(169.8, 169.82)).toBe(false)
  })

  it('aceita tolerância explícita', () => {
    expect(equivalente(100, 100.5, 0.5)).toBe(true)
    expect(equivalente(100, 100.6, 0.5)).toBe(false)
  })
})
