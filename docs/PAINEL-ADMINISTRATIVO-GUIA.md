# Painel administrativo — relatório de implementação e tutorial

**Versão de código:** 2026.12.11.1  
**Área:** painel administrativo do Tempero da Ilma  
**Escopo:** gestão de pedidos, atendimento, cardápio, produção, relatórios e acessos de equipe.

> Este documento acompanha a evolução do código. A publicação no GitHub não altera sozinha o Apps Script que já está implantado na conta Google. Para liberar a nova versão em produção, siga a seção **Publicação segura** ao final.

## 1. O que mudou

O painel passa a ser organizado em oito áreas:

1. **Visão geral:** indicadores operacionais, volume e alertas.
2. **Pedidos:** pesquisa, filtros detalhados, impressão, cadastro manual e ações em lote.
3. **Atendimento:** fila de pedidos que aguardam conferência e mensagens de atualização preparadas.
4. **Kanban:** quadro visual por etapa, com mudança de status por seleção ou arrastar e soltar.
5. **Cardápio:** preços, disponibilidade, comparação entre tamanhos, histórico e programação de disponibilidade.
6. **Produção:** mapa agregado de sabores e tamanhos, observações e impressão.
7. **Relatórios:** indicadores por período e exportação CSV.
8. **Equipe:** contas individuais, perfis e ativação/desativação de acessos.

Também foram acrescentados histórico detalhado dentro de cada pedido, impressão de comandas e restrições de acesso verificadas pelo servidor.

### Arquitetura preservada

O site e o painel continuam hospedados no GitHub Pages. As chamadas administrativas seguem pelo endpoint atual do Cloudflare Worker, que permanece como proxy para o Apps Script. O Apps Script continua acessando a planilha privada do Google Sheets.

**Não é necessário criar outro Worker, projeto Google Cloud, banco de dados, Supabase ou nova planilha.** As novas abas são adicionadas à planilha que já está vinculada ao projeto Apps Script.

## 2. Tutorial das oito áreas

### 2.1 Visão geral

**Para que serve:** visualizar rapidamente o estado da operação.

**Como usar:**
1. Entre no painel com a conta principal ou um perfil autorizado.
2. A primeira tela apresenta os pedidos registrados, aguardando confirmação, em andamento e em rota.
3. A segunda linha apresenta pedidos do dia, pedidos do mês, valor dos pedidos não cancelados e ticket médio, quando o perfil tem permissão para consultar indicadores financeiros.
4. Consulte os alertas operacionais para identificar pedidos que aguardam confirmação e opções avulsas desativadas.

**Como interpretar os números:**
- “Valor de pedidos válidos” soma os pedidos que não estão cancelados.
- “Ticket médio” divide esse valor pela quantidade de pedidos não cancelados.
- Esses indicadores representam valores de pedidos registrados, **não pagamentos recebidos ou conciliados**.
- “Pedidos neste mês” conta todos os registros do mês, inclusive cancelados; o valor financeiro exclui cancelados.

### 2.2 Pedidos

**Para que serve:** localizar, conferir, imprimir e administrar pedidos.

**Pesquisa básica:** use o campo de busca para procurar por código, cliente, telefone ou bairro. O seletor de status limita a lista a uma etapa específica.

**Filtros avançados:**
1. Informe uma data inicial e/ou final para filtrar pela data de criação do pedido.
2. Digite parte do nome do bairro.
3. Escolha a forma de pagamento.
4. Informe valor mínimo e/ou máximo.
5. Os filtros podem ser combinados. Para remover um filtro, limpe o respectivo campo.

**Ver pedido:**
1. Clique em **Ver pedido**.
2. Confira cliente, endereço, pagamento, valores, itens, sabores e observações.
3. Consulte a linha do tempo para saber quando cada status foi alterado, quem fez a alteração e qual observação foi registrada.
4. Use **Imprimir pedido** para abrir uma ficha pronta para impressão.

**Ações em lote:**
1. Marque as caixas dos pedidos desejados ou use **Selecionar visíveis**.
2. Escolha o novo status.
3. Clique em **Aplicar** e confirme a operação.
4. O painel aceita até 50 pedidos por operação e informa quantos foram alterados, mantidos ou tiveram erro.

Use ações em lote somente depois de conferir os pedidos selecionados. Cada mudança gera registro no histórico e prepara a mensagem de atualização correspondente.

**Cadastrar pedido manual:**
1. Clique em **Cadastrar pedido manual**.
2. Informe nome, telefone e endereço.
3. Selecione o bairro e a forma de pagamento.
4. Escolha um combo ativo.
5. Distribua exatamente a quantidade de unidades do combo entre os sabores disponíveis.
6. Inclua observações e marque a autorização de WhatsApp somente quando o cliente tiver concordado.
7. Clique em **Registrar pedido**.

O servidor recalcula o preço do combo e o frete antes de gravar. Nesta primeira versão, o cadastro manual aceita **um combo por registro** e não inclui marmitas avulsas nem aplica automaticamente o benefício de frete grátis de primeira compra. Para esses casos, finalize o pedido pelo fluxo normal do site ou faça a conferência manual com o cliente.

**Limite da lista:** a tela mostra os 200 pedidos mais recentes. Os registros antigos permanecem na planilha e continuam entrando nos relatórios por período.

### 2.3 Atendimento

**Para que serve:** destacar o que precisa de atenção da equipe.

A tela organiza:
- pedidos que ainda estão em **Aguardando confirmação**;
- pedidos com uma mensagem de atualização preparada e ainda não marcada como link aberto.

Clique em **Conferir** ou **Abrir pedido** para abrir os detalhes e continuar o atendimento.

Esta fila organiza pendências registradas no sistema. Ela **não lê nem sincroniza automaticamente conversas do WhatsApp**, não identifica mensagens recebidas e não confirma que uma mensagem foi enviada.

### 2.4 Kanban

**Para que serve:** acompanhar os pedidos em colunas, uma para cada etapa.

**Como usar:**
1. Localize o pedido na coluna correspondente ao status atual.
2. No computador, arraste o cartão para outra coluna; ou use o seletor de etapa no próprio cartão.
3. No celular, prefira o seletor de etapa, que é mais simples que arrastar.
4. A alteração é enviada ao servidor e aparece no histórico do pedido.

Perfis de Cozinha e Entregas têm restrições adicionais:
- **Cozinha:** só pode avançar pedidos para “Em preparação” ou “Pronto para entrega”.
- **Entregas:** só pode atualizar para “Saiu para entrega” ou “Entregue”.

As permissões são verificadas no Apps Script; ocultar uma aba na tela não é a única proteção.

### 2.5 Cardápio

**Preços e disponibilidade:** na seção principal, localize o combo ou sabor, ajuste o preço, marque/desmarque **Ativo** e clique em **Salvar** na mesma linha. O preço é validado no servidor e os pedidos antigos preservam os valores registrados na época da compra.

**Comparação de preços:** use a tabela para comparar os preços de 300g, 350g e 500g dos sabores em que esses tamanhos existem.

**Histórico:** a tabela mostra alterações de preço e disponibilidade, com data e responsável. O histórico começa a ser registrado a partir da ativação desta versão; ele não reconstrói mudanças antigas que não tenham sido gravadas anteriormente.

**Programar disponibilidade:**
1. Selecione o produto.
2. Escolha **Ativar** ou **Desativar**.
3. Informe data e horário futuros.
4. Clique em **Programar alteração**.

O Apps Script executa a programação por um gatilho periódico, configurado para verificar pendências a cada cinco minutos. Assim, a mudança pode ocorrer alguns minutos depois do horário informado, não necessariamente no segundo exato. A programação também é conferida quando o catálogo é consultado.

### 2.6 Produção

**Para que serve:** consolidar o que a cozinha precisa preparar.

O mapa soma sabores e tamanhos dos pedidos nos status:
- Pedido confirmado;
- Em preparação;
- Pronto para entrega.

As quantidades dos sabores de cada combo são lidas do resumo armazenado em cada item. A tela também reúne observações especiais de cada marmita e observações gerais do pedido.

**Como usar:**
1. Abra a área **Produção**.
2. Confira as quantidades consolidadas por sabor e tamanho.
3. Leia todas as observações antes de iniciar o preparo e novamente antes de embalar.
4. Clique em **Imprimir mapa** para gerar uma folha de conferência.

A consolidação depende dos status. Pedidos ainda aguardando confirmação, cancelados ou já em rota/entregues não entram no mapa.

### 2.7 Relatórios

**Como gerar:**
1. Abra **Relatórios**.
2. Informe a data inicial e final.
3. Clique em **Gerar relatório**.
4. Consulte os indicadores, status, formas de pagamento, bairros e produtos mais solicitados.
5. Clique em **Exportar CSV** para abrir os dados em Excel ou outro programa compatível.

Os relatórios consultam a planilha completa, não apenas os 200 pedidos exibidos na tela de Pedidos.

**Atenção à interpretação:** os valores são calculados a partir de pedidos registrados e não confirmam pagamento. A distribuição de valor por sabor dentro de um combo é uma estimativa proporcional ao valor unitário registrado para o combo. Ela é útil para comparar procura, mas não substitui uma ficha de custo ou apuração contábil.

### 2.8 Equipe

**Apenas o administrador principal** pode criar, ativar e desativar usuários.

**Criar um acesso:**
1. Abra **Equipe**.
2. Digite o nome e um identificador de usuário.
3. Escolha o perfil.
4. Clique em **Criar acesso**.
5. Copie a chave exibida e entregue-a ao colaborador por um canal privado.

A chave é mostrada uma única vez. O sistema guarda somente o hash da chave, não o texto original.

**Acesso do colaborador:**
1. Na tela de entrada, preencha o usuário cadastrado.
2. No campo de senha, informe a chave de acesso.
3. Clique em **Entrar no painel**.

**Desativar acesso:** na tabela de usuários, clique em **Desativar**. A sessão do colaborador deixa de ser válida quando o servidor verifica novamente o acesso. Para conceder acesso novamente, clique em **Reativar**. Se a chave tiver sido perdida, desative a conta e crie outra com um novo identificador.

#### Perfis disponíveis

| Perfil | Acesso principal |
|---|---|
| Administrador principal | Todas as áreas e gestão de acessos |
| Gerente | Pedidos, atendimento, Kanban, produção, cardápio, relatórios e ações operacionais |
| Atendimento | Pedidos, atendimento, Kanban, histórico e cadastro manual |
| Cozinha | Kanban, mapa de produção e histórico; sem dados de contato/financeiros no mapa |
| Entregas | Pedidos prontos/em rota, endereços, contato, valores de cobrança e atualização de entrega |
| Cardápio | Preços, disponibilidade, programações e visão de indicadores não financeiros |

O administrador principal continua usando a senha administrativa já configurada, deixando o campo **Usuário** vazio. A senha principal não deve ser compartilhada com a equipe.

## 3. Histórico e mensagens de WhatsApp

Quando um pedido muda de status, o servidor:
1. grava o status novo;
2. registra data, status anterior/novo e responsável no histórico;
3. prepara a mensagem correspondente.

O botão do WhatsApp abre a conversa com o texto pronto. A equipe ainda precisa revisar e tocar em **Enviar**. O painel não consegue confirmar o envio. Mensagens proativas só devem ser abertas quando o cliente autorizou atualizações pelo WhatsApp; sem autorização, a mensagem pode ser copiada para responder em uma conversa já iniciada pelo cliente.

## 4. Publicação segura — passo a passo

**Não substitua a implantação atual por outro projeto.** O objetivo é atualizar o mesmo projeto Apps Script que já alimenta o Worker e a planilha usada em produção.

1. Faça uma cópia de segurança do conteúdo atual de **Code.gs** e confirme que a planilha central está acessível.
2. Integre a branch desta evolução à **main** depois que as verificações automáticas estiverem aprovadas.
3. Abra o repositório integrado e acesse **integrations/google-apps-script/Code.gs**.
4. Copie o conteúdo completo e substitua o conteúdo de **Code.gs** no **mesmo projeto Apps Script já utilizado pelo Worker**.
5. Salve o projeto.
6. No Apps Script, selecione a função **configurarGatilhoProgramacaoCatalogo** e clique em **Executar**. Autorize as permissões solicitadas. Faça isso uma única vez; a função evita criar gatilhos duplicados para o mesmo processo.
7. Abra **Implantar → Gerenciar implantações**.
8. Edite a implantação atual do tipo App da Web e escolha uma **nova versão**. Preserve a execução como proprietário e a política de acesso público que já são usadas pelo proxy.
9. Clique em **Implantar** e conclua a autorização solicitada, caso apareça.
10. Não altere a URL do Worker no arquivo público **js/config/loja.js**. O proxy existente continua apontando para o mesmo endereço **/exec** do Apps Script.
11. Abra o painel administrativo e use **Testar conexão**. A versão esperada é **2026.12.11.1**. Confirme também que as abas **Usuarios**, **HistoricoCatalogo** e **ProgramacaoCatalogo** foram criadas na planilha central.

Se a versão apresentada for antiga, confira se foi atualizada a implantação existente e se o projeto Apps Script usado é o mesmo apontado pelo Worker. Não crie outro deploy ou outra planilha para contornar a mensagem.

## 5. Checklist de validação após a publicação

- [ ] A conexão do painel confirma a versão **2026.12.11.1**.
- [ ] O administrador principal entra com a senha atual, sem preencher Usuário.
- [ ] É possível abrir cada uma das oito áreas.
- [ ] Um pedido existente abre os detalhes, histórico e impressão.
- [ ] Os filtros por período, bairro, pagamento e valor alteram a lista corretamente.
- [ ] Uma ação em lote é testada com um grupo pequeno de pedidos reais selecionados cuidadosamente.
- [ ] O mapa de produção confere com os pedidos confirmados/em preparação/prontos.
- [ ] Um relatório de período conhecido confere com os totais da planilha.
- [ ] Um usuário de equipe de teste entra com usuário e chave; as abas correspondem ao perfil.
- [ ] Um acesso de teste desativado deixa de conseguir consultar o painel.
- [ ] Uma programação de disponibilidade de teste é aplicada pelo gatilho.
- [ ] O Worker continua respondendo pelo endpoint já configurado.

Faça as primeiras validações usando pedidos de baixo risco ou dados de teste claramente identificados. Evite marcar pedidos reais como entregues/cancelados apenas para testar.

## 6. Limites conhecidos desta versão

- A lista de pedidos mostra os 200 registros mais recentes; relatórios consultam a planilha completa.
- O histórico de preços começa após a publicação desta versão; não há reconstrução automática de preços antigos.
- O cadastro manual cria um único combo por pedido e não oferece avulsas nesta versão.
- O cadastro manual calcula o frete normal do bairro e não concede automaticamente o benefício de primeira compra.
- O agendamento de disponibilidade executa em intervalos de cinco minutos, conforme o gatilho do Apps Script.
- A central de atendimento organiza pendências conhecidas pelo sistema; não sincroniza as conversas do WhatsApp.
- Alterações de status preparam mensagens, mas não enviam mensagens automaticamente.
- Indicadores financeiros representam pedidos registrados, não conciliação de recebimentos.
- Os perfis de equipe são predefinidos; a versão atual não oferece criação de permissões personalizadas por pessoa.

## 7. Arquivos principais desta evolução

- **admin.html:** estrutura das oito áreas.
- **js/admin.js:** autenticação, pedidos, detalhes, histórico e impressão.
- **js/admin-advanced.js:** Kanban, atendimento, filtros, relatórios, produção, equipe e ações em lote.
- **css/admin-advanced.css:** estilos responsivos das novas áreas.
- **integrations/google-apps-script/Code.gs:** ações protegidas, dados, relatórios, acessos e rotinas da planilha.
- **js/tests/quality.test.mjs:** testes de integridade e cobertura estrutural do painel.
- **workers/tempero-api/src/index.js:** permanece sem alteração nesta evolução; continua como proxy para o Apps Script existente.
