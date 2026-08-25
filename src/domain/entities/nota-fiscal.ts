import { NotaFiscalInvalidaError } from '../errors/domain.errors.js'
import {
  dataOpcional,
  exigirTexto,
  limpar,
  semUndefined,
  type Lancar,
} from '../validation/campos.js'

/**
 * O veredito do autorizador fiscal sobre uma venda.
 *
 * A entidade modela **o retorno**, não o documento inteiro: o XML trafega como
 * carga opaca em `opcionais.xml`. Interpretar cada campo do layout da NFe seria
 * reimplementar a SEFAZ; o que a orquestração precisa saber é se autorizou, qual
 * a chave e — quando não autorizou — por quê.
 */

export const STATUS_NOTA_FISCAL = ['AUTORIZADA', 'REJEITADA'] as const

export type StatusNotaFiscal = (typeof STATUS_NOTA_FISCAL)[number]

/** NF-e (55) e NFC-e (65). O exemplo em docs/exemplo-nota-fiscal.xml é `mod` 65. */
export const MODELOS_NOTA_FISCAL = [55, 65]

export const CHAVE_ACESSO_DIGITOS = 44

const CHAVE_ACESSO = /^\d{44}$/

export interface NotaFiscalOpcionais {
  readonly modelo?: number
  readonly serie?: number
  readonly numero?: number
  readonly autorizadaEm?: string
  /** `cStat` da SEFAZ: 100 autorizado, 2xx/5xx rejeitado. */
  readonly codigoStatus?: string
  readonly xml?: string
  readonly qrCode?: string
  readonly urlConsulta?: string
}

export interface NotaFiscal {
  readonly vendaId: string
  readonly status: StatusNotaFiscal
  /** 44 dígitos quando autorizada; `null` quando rejeitada — não há documento. */
  readonly chaveAcesso: string | null
  readonly protocolo: string | null
  readonly motivo: string | null
  readonly opcionais: NotaFiscalOpcionais
}

/** Shape do fio, como o autorizador devolve (`PascalCase`). */
export interface CreateNotaFiscalInput {
  Venda_Id: string
  Status: string
  ChaveAcesso?: string | null
  Protocolo?: string | null
  Motivo?: string | null
  Modelo?: number
  Serie?: number
  Numero?: number
  AutorizadaEm?: string | null
  CodigoStatus?: string
  Xml?: string
  QrCode?: string
  UrlConsulta?: string
}

function inteiroNaoNegativoOpcional(
  valor: number | null | undefined,
  campo: string,
  lancar: Lancar
): number | undefined {
  if (valor === null || valor === undefined) return undefined
  if (!Number.isInteger(valor) || valor < 0) {
    lancar(`${campo} deve ser um inteiro não negativo`)
  }
  return valor
}

export function ehStatusNotaFiscal(valor: string): valor is StatusNotaFiscal {
  return (STATUS_NOTA_FISCAL as readonly string[]).includes(valor)
}

/**
 * Único caminho válido para produzir uma NotaFiscal.
 *
 * As invariantes existem porque este dado chega de fora **duas vezes**: pelo
 * webhook do autorizador e, depois, pelo evento que reacorda o workflow. Um
 * retorno "autorizado" sem chave de acesso passaria pelo schema HTTP e só
 * apareceria como `null` na tabela — e a baixa de estoque teria acontecido em
 * cima de um documento que não existe.
 */
export function createNotaFiscal(input: CreateNotaFiscalInput): NotaFiscal {
  const chave = limpar(input.Venda_Id) ?? '#sem-id'
  const lancar: Lancar = mensagem => {
    throw new NotaFiscalInvalidaError(mensagem, chave)
  }

  const vendaId = exigirTexto(input.Venda_Id, 'Venda_Id', lancar)

  const bruto = limpar(input.Status)?.toUpperCase()
  if (bruto === undefined || !ehStatusNotaFiscal(bruto)) {
    lancar(`Status deve ser um de: ${STATUS_NOTA_FISCAL.join(', ')}`)
  }
  const status = bruto

  const chaveAcesso = limpar(input.ChaveAcesso) ?? null
  const protocolo = limpar(input.Protocolo) ?? null
  const motivo = limpar(input.Motivo) ?? null

  if (chaveAcesso !== null && !CHAVE_ACESSO.test(chaveAcesso)) {
    lancar(`ChaveAcesso deve ter ${CHAVE_ACESSO_DIGITOS} dígitos numéricos`)
  }

  if (status === 'AUTORIZADA') {
    if (chaveAcesso === null) {
      lancar('ChaveAcesso é obrigatória quando a nota está AUTORIZADA')
    }
    if (protocolo === null) {
      lancar('Protocolo é obrigatório quando a nota está AUTORIZADA')
    }
  } else if (motivo === null) {
    // Sem motivo, o relatório de callback diria só "rejeitada" e o operador do
    // PDV não teria o que corrigir.
    lancar('Motivo é obrigatório quando a nota está REJEITADA')
  }

  const modelo = inteiroNaoNegativoOpcional(input.Modelo, 'Modelo', lancar)
  if (modelo !== undefined && !MODELOS_NOTA_FISCAL.includes(modelo)) {
    lancar(`Modelo deve ser um de: ${MODELOS_NOTA_FISCAL.join(', ')}`)
  }

  return Object.freeze({
    vendaId,
    status,
    chaveAcesso,
    protocolo,
    motivo,
    opcionais: Object.freeze(
      semUndefined<NotaFiscalOpcionais>({
        modelo,
        serie: inteiroNaoNegativoOpcional(input.Serie, 'Serie', lancar),
        numero: inteiroNaoNegativoOpcional(input.Numero, 'Numero', lancar),
        autorizadaEm:
          dataOpcional(input.AutorizadaEm, 'AutorizadaEm', lancar) ?? undefined,
        codigoStatus: limpar(input.CodigoStatus),
        xml: input.Xml?.trim() || undefined,
        qrCode: limpar(input.QrCode),
        urlConsulta: limpar(input.UrlConsulta),
      })
    ),
  })
}

export function foiAutorizada(nota: NotaFiscal): boolean {
  return nota.status === 'AUTORIZADA'
}

/** Resumo legível para log e para o retorno da run na UI do motor. */
export function resumoDaNota(nota: NotaFiscal): string {
  return nota.status === 'AUTORIZADA'
    ? `AUTORIZADA chave=${nota.chaveAcesso} protocolo=${nota.protocolo}`
    : `REJEITADA ${nota.opcionais.codigoStatus ?? ''} ${nota.motivo ?? ''}`.trim()
}
