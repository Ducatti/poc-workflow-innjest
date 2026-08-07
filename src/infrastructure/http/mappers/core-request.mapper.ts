import type { Artigo } from '../../../domain/entities/artigo.js'
import type { Preco } from '../../../domain/entities/preco.js'
import type { Sku } from '../../../domain/entities/sku.js'
import { semUndefined } from '../../../domain/validation/campos.js'

/**
 * Entidade → corpo esperado pelo core.
 *
 * Fica isolado porque é o ponto mais frágil da POC: o formato exato das três
 * rotas é **presumido** (premissas P-01 a P-03 da spec). Se a premissa cair, o
 * conserto é aqui e no gateway, não espalhado pelo workflow.
 *
 * Campo opcional ausente é **omitido**, não enviado como `null`: mandar `null`
 * onde o cliente não mandou nada é inventar dado, e um core que trata `null` como
 * "apagar o valor" apagaria cadastro por causa disso. `null` explícito do cliente
 * (`Desativacao: null`) é preservado.
 */

export interface ArtigoRequest {
  Artigo_Sku: string
  Descricao: string
  Ncm: string
  OrigemMercadoria: number
  Tags: { Descricao: string; Valor: string }[]
  [campo: string]: unknown
}

export interface SkuRequest {
  Artigo_Sku: string
  Sku: string
  Imagens: { Ordem: number; url: string }[]
  [campo: string]: unknown
}

export interface PrecoRequest {
  PoliticaPreco_Codigo: number
  Artigo_Sku: string
  Sku: string | null
  Vigencia: string
  PrecoVista: number
  [campo: string]: unknown
}

/** O array `Skus` **não** vai: os SKUs têm rota própria (P-01). */
export function paraArtigoRequest(artigo: Artigo): ArtigoRequest {
  const { opcionais } = artigo

  return {
    Artigo_Sku: artigo.artigoSku,
    Descricao: artigo.descricao,
    Ncm: artigo.ncm,
    OrigemMercadoria: artigo.origemMercadoria,
    Tags: artigo.tags.map(tag => ({
      Descricao: tag.descricao,
      Valor: tag.valor,
    })),
    ...semUndefined({
      DescricaoSite: opcionais.descricaoSite,
      DescritivoSite: opcionais.descritivoSite,
      Unidade: opcionais.unidade,
      Vitrine1_Descricao: opcionais.vitrine1Descricao,
      Vitrine2_Descricao: opcionais.vitrine2Descricao,
      Vitrine3_Descricao: opcionais.vitrine3Descricao,
      Vitrine4_Descricao: opcionais.vitrine4Descricao,
      Marca: opcionais.marca,
      Html: opcionais.html,
      Peso: opcionais.peso,
      Altura: opcionais.altura,
      Largura: opcionais.largura,
      Comprimento: opcionais.comprimento,
      Custo: opcionais.custo,
      AvaliacaoNota: opcionais.avaliacaoNota,
      AvaliacaoQuantidade: opcionais.avaliacaoQuantidade,
      Desativacao: opcionais.desativacao,
    }),
  }
}

/** `Artigo_Sku` é acrescentado a partir do pai: no payload o SKU não o carrega (P-02). */
export function paraSkuRequest(sku: Sku): SkuRequest {
  const { opcionais } = sku

  return {
    Artigo_Sku: sku.artigoSku,
    Sku: sku.sku,
    Imagens: sku.imagens.map(imagem => ({
      Ordem: imagem.ordem,
      url: imagem.url,
    })),
    ...semUndefined({
      Sku_Pai: opcionais.skuPai,
      CodigoEcommerce: opcionais.codigoEcommerce,
      Cor: opcionais.cor,
      CorSecundaria: opcionais.corSecundaria,
      Tamanho: opcionais.tamanho,
      DescricaoFiscal: opcionais.descricaoFiscal,
      CodigoEAN: opcionais.codigoEan,
      CodigoEANTributavel: opcionais.codigoEanTributavel,
      CorHexadecimal: opcionais.corHexadecimal,
      CorHexadecimalSecundaria: opcionais.corHexadecimalSecundaria,
      Inclusao: opcionais.inclusao,
      Desativacao: opcionais.desativacao,
    }),
  }
}

export function paraPrecoRequest(preco: Preco): PrecoRequest {
  const { opcionais } = preco

  return {
    PoliticaPreco_Codigo: preco.politicaPrecoCodigo,
    Artigo_Sku: preco.artigoSku,
    // `null` é significativo: preço no nível do artigo, valendo para todos os SKUs.
    Sku: preco.sku,
    Vigencia: preco.vigencia,
    PrecoVista: preco.precoVista,
    ...semUndefined({
      PoliticaPreco_Nome: opcionais.politicaPrecoNome,
      PrecoPrazo: opcionais.precoPrazo,
      PrecoAnterior: opcionais.precoAnterior,
      Condicao: opcionais.condicao,
    }),
  }
}
