import type { CreateArtigoInput } from '../domain/entities/artigo.js'
import type { CreateNotaFiscalInput } from '../domain/entities/nota-fiscal.js'
import type { CreatePrecoInput } from '../domain/entities/preco.js'
import type { CreateVendaInput } from '../domain/entities/venda.js'

/**
 * Os payloads exatos do prompt (`prompts/planejamento-inicial.md`), usados como
 * fixture em toda a suíte.
 *
 * Estar aqui verbatim é o ponto: se uma mudança de schema ou de invariante
 * rejeitar o que o cliente já manda hoje, algum teste quebra. O segundo artigo é
 * o "Produto Mínimo", e é ele que prova que campo opcional é de fato opcional
 * (premissa P-06).
 */
export const ARTIGO_COMPLETO: CreateArtigoInput = {
  Artigo_Sku: 'SKU-001',
  Descricao: 'Camiseta Básica Algodão',
  DescricaoSite: 'Camiseta Básica',
  DescritivoSite: 'Camiseta 100% algodão, gola redonda',
  Ncm: '61091000',
  Unidade: 'UN',
  OrigemMercadoria: 0,
  Vitrine1_Descricao: 'Vestuário',
  Vitrine2_Descricao: 'Camisetas',
  Vitrine3_Descricao: 'Masculino',
  Vitrine4_Descricao: '',
  Marca: 'WizosWear',
  Peso: 0.25,
  Altura: 2.0,
  Largura: 20.0,
  Comprimento: 30.0,
  Html: '<p>Descrição rica do produto</p>',
  AvaliacaoNota: 4.5,
  AvaliacaoQuantidade: 120,
  Desativacao: null,
  Custo: 19.9,
  Tags: [
    { Descricao: 'Cor', Valor: 'Preto' },
    { Descricao: 'Tamanho', Valor: 'M' },
  ],
  Skus: [
    {
      Sku: 'SKU-001-PRETO-M',
      Sku_Pai: 'SKU-001-PRETO',
      CodigoEcommerce: 'ECOM-001-PRETO-M',
      Cor: 'Preto',
      CorSecundaria: '',
      Tamanho: 'M',
      DescricaoFiscal: 'Camiseta Básica Algodão Preto M',
      CodigoEAN: '7891234567890',
      CodigoEANTributavel: '7891234567890',
      CorHexadecimal: '#000000',
      CorHexadecimalSecundaria: '',
      Inclusao: '2026-07-20T00:00:00',
      Desativacao: null,
      Imagens: [
        { Ordem: 1, url: 'https://cdn.exemplo.com/sku-001-preto-m/1.jpg' },
        { Ordem: 2, url: 'https://cdn.exemplo.com/sku-001-preto-m/2.jpg' },
      ],
    },
  ],
}

export const ARTIGO_MINIMO: CreateArtigoInput = {
  Artigo_Sku: 'SKU-002',
  Descricao: 'Produto Mínimo',
  Ncm: '39269090',
  OrigemMercadoria: 0,
  Tags: [],
  Skus: [{ Sku: 'SKU-002-UNICO', Imagens: [] }],
}

export const PAYLOAD_PRODUTOS: CreateArtigoInput[] = [
  ARTIGO_COMPLETO,
  ARTIGO_MINIMO,
]

export const PRECO_VAREJO: CreatePrecoInput = {
  PoliticaPreco_Codigo: 1,
  PoliticaPreco_Nome: 'Tabela Varejo',
  Artigo_Sku: 'SKU-001',
  Sku: null,
  Vigencia: '2026-08-01T00:00:00',
  PrecoVista: 79.9,
  PrecoPrazo: 89.9,
  PrecoAnterior: 99.9,
  Condicao: 'Novo',
}

export const PAYLOAD_PRECOS: CreatePrecoInput[] = [PRECO_VAREJO]

/** Cópia profunda, para um teste alterar o fixture sem contaminar os outros. */
export function comArtigo(
  patch: Partial<CreateArtigoInput>,
  base: CreateArtigoInput = ARTIGO_COMPLETO
): CreateArtigoInput {
  return { ...structuredClone(base), ...patch }
}

export function comPreco(
  patch: Partial<CreatePrecoInput>,
  base: CreatePrecoInput = PRECO_VAREJO
): CreatePrecoInput {
  return { ...structuredClone(base), ...patch }
}

// ─── Venda (spec 002) ────────────────────────────────────────────────────────

/**
 * Um cupom que vende os SKUs do payload de produtos — de propósito: é o mesmo
 * catálogo, e a demo encadeia os dois workflows.
 *
 * As contas fecham e é isso que a INV-V16 confere:
 * item 1 = 2 × 79,90 − 9,90 = 149,90; item 2 = 19,90; total = 169,80 =
 * 100,00 no crédito + 69,80 em dinheiro.
 */
export const VENDA_COMPLETA: CreateVendaInput = {
  Venda_Id: 'VENDA-2026-0001',
  Loja_Id: 'LOJA-SP-01',
  Pdv_Id: 'PDV-03',
  EmitidaEm: '2026-08-12T14:32:10',
  Cliente: { Documento: '34475634008', Nome: 'Consumidor' },
  Itens: [
    {
      NumeroItem: 1,
      Sku: 'SKU-001-PRETO-M',
      Artigo_Sku: 'SKU-001',
      Descricao: 'Camiseta Básica Algodão Preto M',
      Quantidade: 2,
      ValorUnitario: 79.9,
      ValorDesconto: 9.9,
      Ncm: '61091000',
      Cfop: '5102',
      UnidadeComercial: 'UN',
      CodigoEAN: '7891234567890',
    },
    {
      NumeroItem: 2,
      Sku: 'SKU-002-UNICO',
      Artigo_Sku: 'SKU-002',
      Descricao: 'Produto Mínimo',
      Quantidade: 1,
      ValorUnitario: 19.9,
    },
  ],
  Pagamentos: [
    {
      Forma: 'CREDITO',
      Valor: 100,
      Parcelas: 2,
      Bandeira: 'VISA',
      Autorizacao: '883421',
    },
    { Forma: 'DINHEIRO', Valor: 69.8 },
  ],
}

/** Só os campos obrigatórios: prova que o resto é de fato opcional. */
export const VENDA_MINIMA: CreateVendaInput = {
  Venda_Id: 'VENDA-2026-0002',
  Loja_Id: 'LOJA-SP-01',
  Pdv_Id: 'PDV-01',
  EmitidaEm: '2026-08-12T15:00:00',
  Itens: [
    {
      NumeroItem: 1,
      Sku: 'SKU-002-UNICO',
      Artigo_Sku: 'SKU-002',
      Descricao: 'Produto Mínimo',
      Quantidade: 1,
      ValorUnitario: 19.9,
    },
  ],
  Pagamentos: [{ Forma: 'DINHEIRO', Valor: 19.9 }],
}

/**
 * Retorno autorizado, com a chave de acesso do
 * [exemplo real](../../docs/exemplo-nota-fiscal.xml) — 44 dígitos, `mod` 65,
 * série 30.
 */
export const NOTA_AUTORIZADA: CreateNotaFiscalInput = {
  Venda_Id: 'VENDA-2026-0001',
  Status: 'AUTORIZADA',
  ChaveAcesso: '35260607870440001110650300000000021000001943',
  Protocolo: '135260000123456',
  Modelo: 65,
  Serie: 30,
  Numero: 2,
  AutorizadaEm: '2026-08-12T14:32:18-03:00',
  CodigoStatus: '100',
}

export const NOTA_REJEITADA: CreateNotaFiscalInput = {
  Venda_Id: 'VENDA-2026-0001',
  Status: 'REJEITADA',
  CodigoStatus: '539',
  Motivo: 'Duplicidade de NF-e com diferença na chave de acesso',
}

export function comVenda(
  patch: Partial<CreateVendaInput>,
  base: CreateVendaInput = VENDA_COMPLETA
): CreateVendaInput {
  return { ...structuredClone(base), ...patch }
}

export function comNota(
  patch: Partial<CreateNotaFiscalInput>,
  base: CreateNotaFiscalInput = NOTA_AUTORIZADA
): CreateNotaFiscalInput {
  return { ...structuredClone(base), ...patch }
}
