/**
 * Verificações de campo compartilhadas pelas factories de Artigo, SKU e Preço.
 *
 * Cada helper recebe um `lancar` em vez de escolher a classe de erro: quem sabe
 * se a falha é `ARTIGO_INVALIDO` ou `SKU_INVALIDO` é a factory que chamou, não o
 * helper. Isso evita um erro genérico que o relatório de callback não saberia
 * atribuir.
 *
 * Divisão de trabalho com o schema TypeBox da borda HTTP: o schema garante forma
 * (campo presente, tipo certo); aqui mora regra de negócio (NCM com 8 dígitos,
 * ordem de imagem ≥ 1). Regras em
 * specs/001-integracao-produtos-precos/contracts/domain-invariants.md.
 */

/** Assinatura que nunca retorna — o TS entende o fluxo depois da chamada. */
export type Lancar = (mensagem: string) => never

/**
 * Normaliza campo opcional. String vazia é tratada como **ausente**, não como
 * valor inválido: o payload do prompt usa `""` em `CorSecundaria`,
 * `CorHexadecimalSecundaria` e `Vitrine4_Descricao` com esse sentido.
 */
export function limpar(valor: string | null | undefined): string | undefined {
  if (valor === null || valor === undefined) return undefined
  const limpo = valor.trim()
  return limpo === '' ? undefined : limpo
}

export function exigirTexto(
  valor: string | null | undefined,
  campo: string,
  lancar: Lancar
): string {
  return limpar(valor) ?? lancar(`${campo} é obrigatório`)
}

export function limitarTamanho(
  valor: string,
  campo: string,
  maximo: number,
  lancar: Lancar
): string {
  if (valor.length > maximo) {
    lancar(`${campo} deve ter no máximo ${maximo} caracteres`)
  }
  return valor
}

/**
 * `Date.parse` é permissivo demais para validar campo de data — aceita coisas
 * como `"61091000"` em alguns runtimes. Exigir o prefixo `YYYY-MM-DD` antes
 * fecha essa porta, e ainda aceita os formatos do prompt
 * (`"2026-07-20T00:00:00"`, sem timezone).
 */
export function ehDataIso(valor: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}([T ].*)?$/.test(valor)) return false
  return !Number.isNaN(Date.parse(valor))
}

/**
 * Preserva a distinção entre `null` e ausente: `Desativacao: null` é valor
 * explícito do cliente e trafega até o core como `null`; campo ausente é
 * omitido do corpo.
 */
export function dataOpcional(
  valor: string | null | undefined,
  campo: string,
  lancar: Lancar
): string | null | undefined {
  if (valor === null) return null
  const limpo = limpar(valor)
  if (limpo === undefined) return undefined
  if (!ehDataIso(limpo)) lancar(`${campo} deve ser uma data ISO válida`)
  return limpo
}

export function exigirDataIso(
  valor: string | null | undefined,
  campo: string,
  lancar: Lancar
): string {
  const limpo = exigirTexto(valor, campo, lancar)
  if (!ehDataIso(limpo)) lancar(`${campo} deve ser uma data ISO válida`)
  return limpo
}

export function numeroNaoNegativoOpcional(
  valor: number | null | undefined,
  campo: string,
  lancar: Lancar
): number | undefined {
  if (valor === null || valor === undefined) return undefined
  if (!Number.isFinite(valor) || valor < 0) {
    lancar(`${campo} deve ser um número não negativo`)
  }
  return valor
}

export function exigirNumeroPositivo(
  valor: number | null | undefined,
  campo: string,
  lancar: Lancar
): number {
  if (valor === null || valor === undefined) {
    lancar(`${campo} é obrigatório`)
  }
  if (!Number.isFinite(valor) || valor <= 0) {
    lancar(`${campo} deve ser maior que zero`)
  }
  return valor
}

export function numeroPositivoOpcional(
  valor: number | null | undefined,
  campo: string,
  lancar: Lancar
): number | undefined {
  if (valor === null || valor === undefined) return undefined
  if (!Number.isFinite(valor) || valor <= 0) {
    lancar(`${campo} deve ser maior que zero`)
  }
  return valor
}

export function exigirInteiroEntre(
  valor: number | null | undefined,
  campo: string,
  minimo: number,
  maximo: number,
  lancar: Lancar
): number {
  if (
    valor === null ||
    valor === undefined ||
    !Number.isInteger(valor) ||
    valor < minimo ||
    valor > maximo
  ) {
    lancar(`${campo} deve ser um inteiro entre ${minimo} e ${maximo}`)
  }
  return valor
}

export function ehUrlHttp(valor: string): boolean {
  try {
    const url = new URL(valor)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Remove as chaves `undefined` do objeto. Usado nos blocos de campos opcionais
 * das entidades: `JSON.stringify` omite `undefined`, mas `Object.keys` não, e a
 * diferença aparece em asserção de teste e em log.
 */
export function semUndefined<T extends object>(objeto: T): T {
  return Object.fromEntries(
    Object.entries(objeto).filter(([, valor]) => valor !== undefined)
  ) as T
}
