
### Objetivo
O Objetivo é fazer uma POC de um workflow de integração para demonstrar as funcionalidades do Inngest.

### Contexto
Tenho este repo criado a partir de um template typescript + fastify + DI. 
A partir dele quero criar um workflow que utiliza o Inngest como gerenciador
Este Workflow irá se comunicar com banco de dados e uma API externa chamda de core, dependendo do workflow.
O innjest deve subir através do docker.
Por ora, implementar estas duas integrações

#### Integração de Artigos/Skus
Um sistema externo (cliente) irá enviar o payload de artigos/Skus na mesma mensagem. 
O Workflow precisa validar o json do payload e deve chamar dois endpoints do core:
- /api/IntegracaoProduto/Artigo
- /api/IntegracaoProduto/SKU
Primeiro o workflow precisa integrar o artigo, e depois o SKU. Caso aconteça erros o workflow precisa chamar um callback 
do cliente.

#### Integração de tabelas de preços
O sistema externo (cliente) irá enviar um payload com a tabela de preço. 
O Workflow deve validar o payload e chamar o endpoint /api/IntegracaoProduto/Preco para a integração
Caso aconteça erros o workflow precisa chamar um callback do cliente.

### Exemplos
#### Payload de produto
``` JSON
[
  {
    "Artigo_Sku": "SKU-001",
    "Descricao": "Camiseta Básica Algodão",
    "DescricaoSite": "Camiseta Básica",
    "DescritivoSite": "Camiseta 100% algodão, gola redonda",
    "Ncm": "61091000",
    "Unidade": "UN",
    "OrigemMercadoria": 0,
    "Vitrine1_Descricao": "Vestuário",
    "Vitrine2_Descricao": "Camisetas",
    "Vitrine3_Descricao": "Masculino",
    "Vitrine4_Descricao": "",
    "Marca": "WizosWear",
    "Peso": 0.250,
    "Altura": 2.0,
    "Largura": 20.0,
    "Comprimento": 30.0,
    "Html": "<p>Descrição rica do produto</p>",
    "AvaliacaoNota": 4.5,
    "AvaliacaoQuantidade": 120,
    "Desativacao": null,
    "Custo": 19.90,
    "Tags": [
      { "Descricao": "Cor", "Valor": "Preto" },
      { "Descricao": "Tamanho", "Valor": "M" }
    ],
    "Skus": [
      {
        "Sku": "SKU-001-PRETO-M",
        "Sku_Pai": "SKU-001-PRETO",
        "CodigoEcommerce": "ECOM-001-PRETO-M",
        "Cor": "Preto",
        "CorSecundaria": "",
        "Tamanho": "M",
        "DescricaoFiscal": "Camiseta Básica Algodão Preto M",
        "CodigoEAN": "7891234567890",
        "CodigoEANTributavel": "7891234567890",
        "CorHexadecimal": "#000000",
        "CorHexadecimalSecundaria": "",
        "Inclusao": "2026-07-20T00:00:00",
        "Desativacao": null,
        "Imagens": [
          { "Ordem": 1, "url": "https://cdn.exemplo.com/sku-001-preto-m/1.jpg" },
          { "Ordem": 2, "url": "https://cdn.exemplo.com/sku-001-preto-m/2.jpg" }
        ]
      }
    ]
  },
  {
    "Artigo_Sku": "SKU-002",
    "Descricao": "Produto Mínimo",
    "Ncm": "39269090",
    "OrigemMercadoria": 0,
    "Tags": [],
    "Skus": [
      {
        "Sku": "SKU-002-UNICO",
        "Imagens": []
      }
    ]
  }
]
``` 

#### Payload de produto
``` JSON
[
{
    "PoliticaPreco_Codigo": 1,
    "PoliticaPreco_Nome": "Tabela Varejo",
    "Artigo_Sku": "SKU-001",
    "Sku": null,
    "Vigencia": "2026-08-01T00:00:00",
    "PrecoVista": 79.90,
    "PrecoPrazo": 89.90,
    "PrecoAnterior": 99.90,
    "Condicao": "Novo"
  }
]
``` 

### tarefa
Me ajude a planejar, criar as etapas de implementação e implementar

