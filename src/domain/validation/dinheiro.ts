/**
 * Aritmética de dinheiro em duas casas.
 *
 * `0.1 + 0.2 !== 0.3` em ponto flutuante, e uma venda soma item por item: sem
 * arredondar a cada passo, o total de dez itens diverge do somatório dos
 * pagamentos por centavos e a invariante INV-V16 rejeitaria venda legítima.
 *
 * Não é uma classe `Dinheiro`: os valores atravessam a serialização de um passo
 * de workflow durável, e o repo mantém entidade como dado plano (ADR-008). O que
 * precisa existir é a regra de arredondamento, num lugar só.
 */

export const CASAS_DECIMAIS = 2

const FATOR = 10 ** CASAS_DECIMAIS

/** Meio centavo para cima, que é a convenção do varejo brasileiro. */
export function arredondarMoeda(valor: number): number {
  return Math.round((valor + Number.EPSILON) * FATOR) / FATOR
}

/** Soma arredondando o acumulado, não só o total: erro não se propaga. */
export function somarMoeda(valores: readonly number[]): number {
  return valores.reduce((total, valor) => arredondarMoeda(total + valor), 0)
}

/**
 * Comparação com tolerância de um centavo. O PDV calcula o troco com a própria
 * aritmética; exigir igualdade binária rejeitaria venda correta por diferença de
 * arredondamento na origem.
 */
export function equivalente(a: number, b: number, tolerancia = 0.01): boolean {
  // A diferença também é arredondada, e não por preciosismo: `169.80 - 169.79`
  // dá 0.010000000000019327 em binário, que é maior que a tolerância de um
  // centavo. Sem esta linha, a função teria exatamente o defeito que ela existe
  // para evitar.
  const diferenca = arredondarMoeda(
    Math.abs(arredondarMoeda(a) - arredondarMoeda(b))
  )

  return diferenca <= tolerancia
}
