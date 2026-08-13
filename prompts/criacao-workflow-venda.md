### Contexto
Esta é uma POC de desenvolvimento de um microserviços integrado ao inngest. Este workflow futuramente servirá para fazer integrações entre um sistema PDV e os sistemas das lojas (DB, ERP, autorizador de NFe). Anteriormente já foi feito o workflow para integração de catalago de produtos e preço, mais informações nesta spec: [Integração de Produtos e Tabelas de Preço via Inngest](001-integracao-produtos-precos/spec.md)

### Objetivo deste caso de uso
Criar o workflow de integraçao de venda. Este workflow deve receber uma venda, validar o payload e executar os seguintes passos:
- Persistir a venda no DB (postgre) 
    * A venda deve conter itens de produto, quantidades, valores e formas de pagamento. Montar o modelo de venda considerando o payload de produtos já definido 
- Invoca um serviço para emitir um documento fiscal
    * Este serviço pode ser um mock da mesma forma que foi feito com o Core deste projeto
    * O retorno deste serviço deve ser de forma assincrona, ou seja, em um step o workflow irá invocar o serviço enviando os dados de venda e em outro irá aguardar o retorno da nota autorizada. 
- Efetuar o baixa do estoque após a nota ser aprovada
    * O estoque deve estar no postgre

### Exemplos
Exemplo de nota fiscal que pode ser usado no step que aguarda a autorização: [Nf exemplo](../docs/exemplo-nota-fiscal.xml)

### Tarefa
Me ajude a desenvolver este workflow