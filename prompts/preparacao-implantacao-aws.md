Preciso preparar esta POC para o ambiente de produção. Ela será implementada na nuvem AWS do cliente (chamado Kabum) e será o integrador do sistema. 
Ela será responsavel por integrar/alimentar os dados entre o Kabum o sistema de PDV que será instalado na nuvem do Cliente. 
O Sistema PDV foi desenvolvido pela Wizos (Empresa que eu trabalho). possui um serviço Core chamado WizosCore que expoe os endpoints de Produtos, preços, Clientes entre outros
onde o Workflow irá fazer as integrações. O Core foi desenvolvido em C#, framework antigo, e roda como aplicacao do IIS.
O Sistema master é o Kabum, ele é a fonte de verdade e irá ser a parte ativa da  integração para carga de dados como por exemplo Produtos, preços, Clientes, ele que chamará o integrador. 
Tambem haverá integração no sentido Wizos->kabum para integrar Vendas, Pedidos, Notas fiscais, dados que nascerão na Wizos e precisam ir para o Kabum.
Preciso criar a especificação técnica para que o pessoal da Kabum provisione os componentes necessários na AWS para fazer a implantação. 
O Escopo aqui é o Innjest + seus componentes (Postgre + Redis) com suas versoes compativeis e a API de Workflow.
Algumas perguntas que preciso responder:
- Em quais componentes da AWS é melhor rodar o Innjest e suas dependencias considerando a arquitetura PDV/Kabum?
- Preciso disponibilizar um APIGateway para o sistema da Kabum consiga atingir os endpoints de integração expostos no Workflow?
Pode enviar sugestões, me pergunte quando for necessário uma decisão.
Preciso montar um documento descrevendo de forma reduzida os requisitos para a implantação. Deve conter um desenho da arquitetura.

