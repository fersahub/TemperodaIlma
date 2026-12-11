/**
 * Backend público de avaliações — Tempero da Ilma
 *
 * Implantação: Apps Script como Web App, executar como proprietário,
 * acesso "Qualquer pessoa". A planilha permanece privada.
 *
 * GET ?action=list&callback=nomeDaFuncao  -> resumo público (JSONP somente leitura)
 * GET ?action=check&orderId=...&callback=... -> informa apenas se o código já foi usado
 * POST payload=<JSON> -> grava uma avaliação e publica automaticamente
 */

const CONFIG = {
  SPREADSHEET_PROPERTY: 'TEMPERODA_ILMA_REVIEWS_SHEET_ID',
  SALT_PROPERTY: 'TEMPERODA_ILMA_REVIEWS_HASH_SALT',
  SHEET_NAME: 'Avaliacoes',
  STATUS_PUBLICADO: 'PUBLICADO',
  STATUS_OCULTO: 'OCULTO',
  HEADERS: [
    'ID',
    'Criado em',
    'Código do pedido (hash)',
    'Nome público',
    'Nota geral',
    'Comentário geral',
    'Notas por sabor (JSON)',
    'Status'
  ]
};

// IDs estáveis do catálogo atual. Atualize esta relação quando cadastrar novos sabores.
const SABORES_PERMITIDOS = {
  f1: 'Panqueca de Frango',
  f2: 'Bife de Carne Temperada',
  f3: 'Carne Moída com Caponata',
  f4: 'Feijoada de Feijão Preto',
  f5: 'Carne de Panela com Batatas',
  f7: 'Strogonoff de Frango',
  f8: 'Quiabada de Frango',
  f9: 'Panqueca de Carne Moída',
  f10: 'Bife de Carne Acebolado',
  f11: 'Carne Moída com Mix de Verduras',
  f12: 'Penne a Bolonhesa',
  f13: 'Espaguete com Almôndegas',
  f14: 'Frango ao Creme de Milho',
  f15: 'Carne de Panela Desfiada',
  f16: 'Lombo de Boi recheado',
  f17: 'Omelete de Frango',
  f18: 'Bife de Frango Acebolado',
  f19: 'Panqueca de Frango (Farinha Integral)',
  f20: 'Frango com Purê de Mandioquinha',
  f21: 'Escondidinho Fit',
  f22: 'Macarrão Integral com Almôndegas',
  f23: 'Carne Moída com Arroz Funcional'
};

function configurarSistemaAvaliacoesBase_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(CONFIG.SPREADSHEET_PROPERTY);
  var planilha;

  if (id) {
    planilha = SpreadsheetApp.openById(id);
  } else {
    planilha = SpreadsheetApp.create('Tempero da Ilma — Avaliações de clientes');
    props.setProperty(CONFIG.SPREADSHEET_PROPERTY, planilha.getId());
  }

  var aba = planilha.getSheetByName(CONFIG.SHEET_NAME);
  if (!aba) {
    aba = planilha.getSheets()[0];
    aba.setName(CONFIG.SHEET_NAME);
  }

  if (aba.getLastRow() === 0) {
    aba.getRange(1, 1, 1, CONFIG.HEADERS.length).setValues([CONFIG.HEADERS]);
    aba.setFrozenRows(1);
    aba.getRange(1, 1, 1, CONFIG.HEADERS.length).setFontWeight('bold');
    aba.autoResizeColumns(1, CONFIG.HEADERS.length);
  }

  if (!props.getProperty(CONFIG.SALT_PROPERTY)) {
    props.setProperty(CONFIG.SALT_PROPERTY, Utilities.getUuid() + Utilities.getUuid());
  }

  var resultado = {
    ok: true,
    spreadsheetUrl: planilha.getUrl(),
    sheetName: CONFIG.SHEET_NAME,
    message: 'Planilha configurada. Agora publique este projeto como um App da Web.'
  };
  Logger.log(JSON.stringify(resultado));
  return resultado;
}

function doGetAvaliacoes_(e) {
  var params = e && e.parameter ? e.parameter : {};
  var callback = params.callback || '';
  try {
    var action = params.action || 'list';
    if (action === 'check') {
      var orderId = String(params.orderId || '').trim();
      if (!validarCodigoPedido_(orderId)) {
        return resposta_(callback, { ok: false, exists: false });
      }
      return resposta_(callback, {
        ok: true,
        exists: pedidoJaAvaliado_(hashPedido_(orderId))
      });
    }

    if (action !== 'list') {
      return resposta_(callback, { ok: false, message: 'Ação inválida.' });
    }

    return resposta_(callback, obterResumoPublico_());
  } catch (erro) {
    return resposta_(callback, { ok: false, message: 'Não foi possível consultar as avaliações.' });
  }
}

function doPostAvaliacoes_(e) {
  var params = e && e.parameter ? e.parameter : {};
  // Campo-isca: bots que o preencherem são ignorados sem gravar conteúdo.
  if (String(params.website || '').trim()) {
    return respostaTexto_({ ok: true });
  }

  var lock = LockService.getScriptLock();
  try {
    var payloadText = String(params.payload || '');
    if (!payloadText || payloadText.length > 12000) {
      throw new Error('Dados de avaliação inválidos.');
    }

    var payload = JSON.parse(payloadText);
    var review = validarAvaliacao_(payload);
    if (payload.consent !== true) throw new Error('A autorização de publicação é obrigatória.');
    if (!pedidoPodeSerAvaliado_(review.orderId)) throw new Error('A avaliação só fica disponível após a entrega confirmada pela loja.');
    lock.waitLock(8000);

    var orderHash = hashPedido_(review.orderId);
    if (pedidoJaAvaliado_(orderHash)) {
      return respostaTexto_({ ok: false, duplicate: true, message: 'Este pedido já possui uma avaliação.' });
    }

    var aba = obterAba_();
    aba.appendRow([
      Utilities.getUuid(),
      new Date(),
      orderHash,
      protegerTextoPlanilha_(review.displayName),
      review.overallRating,
      protegerTextoPlanilha_(review.overallComment),
      protegerTextoPlanilha_(JSON.stringify(review.flavorRatings)),
      CONFIG.STATUS_PUBLICADO
    ]);

    return respostaTexto_({ ok: true, published: true });
  } catch (erro) {
    return respostaTexto_({
      ok: false,
      message: erro && erro.message ? String(erro.message).slice(0, 180) : 'Não foi possível registrar a avaliação.'
    });
  } finally {
    try {
      if (lock.hasLock()) lock.releaseLock();
    } catch (ignorar) {}
  }
}

function validarAvaliacao_(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Avaliação inválida.');
  var orderId = String(payload.orderId || '').trim();
  if (!validarCodigoPedido_(orderId)) throw new Error('Código do pedido inválido.');

  var notaGeral = Number(payload.overallRating);
  if (!Number.isInteger(notaGeral) || notaGeral < 1 || notaGeral > 5) {
    throw new Error('Informe a nota geral de 1 a 5.');
  }

  var nome = limparTexto_(payload.displayName, 35) || 'Cliente';
  var comentario = limparTexto_(payload.overallComment, 500);
  var recebidas = Array.isArray(payload.flavorRatings) ? payload.flavorRatings : [];
  if (!recebidas.length || recebidas.length > 20) {
    throw new Error('O pedido precisa conter ao menos um sabor para avaliar.');
  }

  var ids = {};
  var sabores = recebidas.map(function(item) {
    var id = String(item && item.id || '');
    var nota = Number(item && item.rating);
    if (!Object.prototype.hasOwnProperty.call(SABORES_PERMITIDOS, id)) {
      throw new Error('Um dos sabores não é válido.');
    }
    if (ids[id]) throw new Error('Há sabores repetidos na avaliação.');
    if (!Number.isInteger(nota) || nota < 1 || nota > 5) {
      throw new Error('Informe uma nota para cada sabor.');
    }
    ids[id] = true;
    return { id: id, name: SABORES_PERMITIDOS[id], rating: nota };
  });

  return {
    orderId: orderId,
    displayName: nome,
    overallRating: notaGeral,
    overallComment: comentario,
    flavorRatings: sabores
  };
}

function validarCodigoPedido_(orderId) {
  return /^[A-Fa-f0-9]{24}$/.test(String(orderId || ''));
}

function limparTexto_(valor, limite) {
  return String(valor || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .trim()
    .slice(0, limite);
}

function protegerTextoPlanilha_(valor) {
  var texto = String(valor || '');
  return /^[=+\-@]/.test(texto) ? "'" + texto : texto;
}

function hashPedido_(orderId) {
  var salt = PropertiesService.getScriptProperties().getProperty(CONFIG.SALT_PROPERTY);
  if (!salt) throw new Error('Execute configurarSistemaAvaliacoes antes de publicar.');
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(orderId) + salt,
    Utilities.Charset.UTF_8
  );
  return bytes.map(function(byte) {
    var valor = (byte + 256) % 256;
    return ('0' + valor.toString(16)).slice(-2);
  }).join('');
}

function pedidoJaAvaliado_(hash) {
  var aba = obterAba_();
  var ultimaLinha = aba.getLastRow();
  if (ultimaLinha < 2) return false;
  var codigos = aba.getRange(2, 3, ultimaLinha - 1, 1).getValues();
  return codigos.some(function(linha) {
    return String(linha[0]) === hash;
  });
}

function obterAba_() {
  var id = PropertiesService.getScriptProperties().getProperty(CONFIG.SPREADSHEET_PROPERTY);
  if (!id) throw new Error('Execute configurarSistemaAvaliacoes antes de publicar.');
  var planilha = SpreadsheetApp.openById(id);
  var aba = planilha.getSheetByName(CONFIG.SHEET_NAME);
  if (!aba) throw new Error('A aba de avaliações não foi encontrada.');
  return aba;
}

function obterResumoPublico_() {
  var aba = obterAba_();
  var ultimaLinha = aba.getLastRow();
  var resultado = {
    ok: true,
    overall: { count: 0, average: null },
    flavors: {},
    comments: []
  };
  if (ultimaLinha < 2) return resultado;

  var linhas = aba.getRange(2, 1, ultimaLinha - 1, CONFIG.HEADERS.length).getValues();
  var somaGeral = 0;
  linhas.forEach(function(linha) {
    if (String(linha[7]) !== CONFIG.STATUS_PUBLICADO) return;

    var notaGeral = Number(linha[4]);
    if (Number.isInteger(notaGeral) && notaGeral >= 1 && notaGeral <= 5) {
      resultado.overall.count++;
      somaGeral += notaGeral;
    }

    var data = linha[1] instanceof Date
      ? Utilities.formatDate(linha[1], 'America/Bahia', 'yyyy-MM-dd')
      : String(linha[1] || '');

    var comentario = String(linha[5] || '');
    if (comentario) {
      resultado.comments.push({
        name: String(linha[3] || 'Cliente'),
        rating: notaGeral,
        comment: comentario,
        date: data
      });
    }

    var sabores;
    try {
      sabores = JSON.parse(String(linha[6] || '[]'));
    } catch (ignorar) {
      sabores = [];
    }
    if (!Array.isArray(sabores)) return;

    sabores.forEach(function(item) {
      var id = String(item && item.id || '');
      var nota = Number(item && item.rating);
      if (!Object.prototype.hasOwnProperty.call(SABORES_PERMITIDOS, id)) return;
      if (!Number.isInteger(nota) || nota < 1 || nota > 5) return;

      if (!resultado.flavors[id]) {
        resultado.flavors[id] = {
          name: SABORES_PERMITIDOS[id],
          count: 0,
          average: 0,
          sum: 0
        };
      }
      resultado.flavors[id].count++;
      resultado.flavors[id].sum += nota;
    });
  });

  if (resultado.overall.count) {
    resultado.overall.average = arredondarUmaCasa_(somaGeral / resultado.overall.count);
  }

  Object.keys(resultado.flavors).forEach(function(id) {
    var sabor = resultado.flavors[id];
    sabor.average = arredondarUmaCasa_(sabor.sum / sabor.count);
    delete sabor.sum;
  });

  resultado.comments.sort(function(a, b) {
    return String(b.date).localeCompare(String(a.date));
  });
  resultado.comments = resultado.comments.slice(0, 12);
  return resultado;
}

function arredondarUmaCasa_(valor) {
  return Math.round(Number(valor) * 10) / 10;
}

function resposta_(callback, dados) {
  var json = JSON.stringify(dados).replace(/</g, '\\u003c');
  if (callback && /^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function respostaTexto_(dados) {
  return ContentService.createTextOutput(JSON.stringify(dados))
    .setMimeType(ContentService.MimeType.JSON);
}


/* ------------------------------------------------------------------
 * Gestão centralizada: pedidos, clientes, itens e notificações.
 * Mantém a aba Avaliacoes existente e cria as novas abas na mesma planilha.
 * ------------------------------------------------------------------ */

var TEMPERO_API_VERSION = '2026.12.11.4';

var GESTAO = {
  ADMIN_SECRET_PROPERTY: 'TEMPERODA_ILMA_ADMIN_SECRET',
  ADMIN_SESSION_VERSION_PROPERTY: 'TEMPERODA_ILMA_ADMIN_SESSION_VERSION',
  ADMIN_SETUP_CODE_HASH_PROPERTY: 'TEMPERODA_ILMA_ADMIN_SETUP_CODE_HASH',
  ADMIN_SETUP_CODE_EXPIRES_PROPERTY: 'TEMPERODA_ILMA_ADMIN_SETUP_CODE_EXPIRES',
  STAFF_SESSION_VERSION_PREFIX: 'TEMPERODA_ILMA_STAFF_SESSION_VERSION_',
  SHEETS: {
    ORDERS: 'Pedidos',
    ITEMS: 'ItensPedidos',
    CLIENTS: 'Clientes',
    HISTORY: 'HistoricoPedidos',
    NOTIFICATIONS: 'Notificacoes',
    SETTINGS: 'Configuracoes',
    SHIPPING: 'Fretes',
    PRODUCTS: 'Produtos',
    CATALOG: 'Catalogo',
    USERS: 'Usuarios',
    CATALOG_HISTORY: 'HistoricoCatalogo',
    CATALOG_SCHEDULE: 'ProgramacaoCatalogo'
  },
  ORDER_HEADERS: [
    'ID do pedido','Código de avaliação','Criado em','Atualizado em','Status',
    'Cliente','Telefone','Aceita atualizações WhatsApp','CEP','Rua','Número',
    'Complemento','Bairro','Pagamento','Troco','Observações','Subtotal',
    'Frete','Total','Data de entrega','Cidade'
  ],
  ITEM_HEADERS: [
    'Pedido ID','Tipo','Referência','Produto','Sabor/Resumo','Tamanho',
    'Quantidade','Valor unitário','Subtotal','Observação'
  ],
  CLIENT_HEADERS: [
    'Telefone','Nome','CEP','Rua','Número','Complemento','Bairro',
    'Primeiro pedido','Último pedido','Quantidade de pedidos','Total em pedidos',
    'Aceita atualizações WhatsApp'
  ],
  HISTORY_HEADERS: [
    'ID','Pedido ID','Data e hora','Status anterior','Novo status',
    'Observação interna','Responsável'
  ],
  NOTIFICATION_HEADERS: [
    'ID','Pedido ID','Criada em','Telefone','Status do pedido',
    'Mensagem preparada','Situação da notificação','Atualizada em'
  ],
  SETTINGS_HEADERS: ['Chave','Valor','Atualizado em'],
  SHIPPING_HEADERS: ['Bairro','Taxa','Ativo'],
  PRODUCT_HEADERS: ['ID','Produto','Categoria','Disponível'],
  CATALOG_HEADERS: ['ID','Tipo','Nome','Categoria','Tamanho','Quantidade','Preço','Ativo','Atualizado em'],
  USER_HEADERS: ['ID','Nome','Usuário','Hash da chave','Perfil','Ativo','Criado em','Último acesso'],
  CATALOG_HISTORY_HEADERS: ['ID','Catalogo ID','Data e hora','Preço anterior','Preço novo','Ativo anterior','Ativo novo','Responsável'],
  CATALOG_SCHEDULE_HEADERS: ['ID','Catalogo ID','Novo status','Efetivar em','Aplicada em','Criada em','Responsável'],
  STATUSES: [
    'Aguardando confirmação','Pedido confirmado','Em preparação',
    'Pronto para entrega','Saiu para entrega','Entregue','Cancelado'
  ]
};

var COMBOS_PERMITIDOS_ = {
  'combo-5-350g': { name: 'Combo 5 Marmitas - 350g', qty: 5, price: 100, type: 'Tradicional' },
  'combo-10-350g': { name: 'Combo 10 Marmitas - 350g', qty: 10, price: 200, type: 'Tradicional' },
  'combo-5-500g': { name: 'Combo 5 Marmitas - 500g', qty: 5, price: 125, type: 'Tradicional' },
  'combo-10-500g': { name: 'Combo 10 Marmitas - 500g', qty: 10, price: 250, type: 'Tradicional' },
  'combo-5-300g-fit': { name: 'Combo 5 Marmitas FIT - 300g', qty: 5, price: 130, type: 'Linha Fit' },
  'combo-10-300g-fit': { name: 'Combo 10 Marmitas FIT - 300g', qty: 10, price: 260, type: 'Linha Fit' }
};
var SABORES_FIT_IDS_ = { f12:true, f19:true, f20:true, f21:true, f22:true, f23:true };
var STATUS_INICIAL_PEDIDO_ = 'Aguardando confirmação';

var FRETES_INICIAIS_ = [
  ['São Caetano',7],['Boa Vista de São Caetano',7],['Capelinha',7],['Calafate',7],
  ['Fazenda Grande do Retiro',7],['Largo do Tanque',7],['Liberdade',7],['Retiro',7],
  ['IAPI',7],['Curuzu',7],['Pirajá',8.5],['Campinas de Pirajá',8.5],['Marechal Rondon',8.5],
  ['Brotas',9],['Campinas de Brotas',9],['Matatu',9],['Vila Laura',9],['Bonocô',9],
  ['Nazaré',9],['Centro',9],['Campo Grande',9],['Garcia',9],['Barris',9],['Tororó',9],
  ['Graça',9],['Calçada',10],['Mares',10],['Roma',10],['Uruguai',10],['Massaranduba',10],
  ['Boa Viagem',10],['Ribeira',10],['Bonfim',10],['Monte Serrat',10],['Cabula',10],
  ['Saboeiro',10],['Narandiba',10],['Pernambués',10],['Beiru / Tancredo Neves',10],
  ['Doron',10],['Engomadeira',10],['Mata Escura',10],['Imbuí',10],['Stiep',12],
  ['Barra',12],['Ondina',12],['Rio Vermelho',12],['Federação',12],
  ['Engenho Velho da Federação',12],['Amaralina',12],['Pituba',12],['Itaigara',12],
  ['Horto Florestal',12],['Costa Azul',12],['Pau da Lima',13],['São Marcos',13],
  ['Sete de Abril',13],['Castelo Branco',13],['Canabrava',13],['Dom Avelar',13],
  ['Cajazeiras (I a XI)',13],['Fazenda Grande (1 a 4)',13],['Boca da Mata',13],
  ['Boca do Rio',15],['Patamares',15],['Piatã',15],['Itapuã',15],['Stella Maris',15],
  ['Bairro da Paz',15],['Mussurunga',15],['São Cristóvão',15],
  ['Jardim das Margaridas',15],['Lobato',15],['Plataforma',15],['Periperi',15],
  ['Coutos',15],['Fazenda Coutos',15],['Paripe',15],['Valéria',15]
];


/* Catálogo comercial: preços e disponibilidade editáveis pelo painel. */
var CATALOGO_COMBOS_FIXOS_ = [
  {id:'combo-5-350g',tipo:'COMBO',nome:'Combo 5 Marmitas - 350g',categoria:'Tradicional',tamanho:'350g',quantidade:5,preco:100,ativo:true},
  {id:'combo-10-350g',tipo:'COMBO',nome:'Combo 10 Marmitas - 350g',categoria:'Tradicional',tamanho:'350g',quantidade:10,preco:200,ativo:true},
  {id:'combo-5-500g',tipo:'COMBO',nome:'Combo 5 Marmitas - 500g',categoria:'Tradicional',tamanho:'500g',quantidade:5,preco:125,ativo:true},
  {id:'combo-10-500g',tipo:'COMBO',nome:'Combo 10 Marmitas - 500g',categoria:'Tradicional',tamanho:'500g',quantidade:10,preco:250,ativo:true},
  {id:'combo-5-300g-fit',tipo:'COMBO',nome:'Combo 5 Marmitas FIT - 300g',categoria:'Linha Fit',tamanho:'300g',quantidade:5,preco:130,ativo:true},
  {id:'combo-10-300g-fit',tipo:'COMBO',nome:'Combo 10 Marmitas FIT - 300g',categoria:'Linha Fit',tamanho:'300g',quantidade:10,preco:260,ativo:true}
];
var CATALOGO_LEGADO_AVULSAS_ = {
  'Tradicional|350g':{id:'avulsa-tradicional-350g'},
  'Tradicional|500g':{id:'avulsa-tradicional-500g'},
  'Linha Fit|300g':{id:'avulsa-fit-300g'}
};
function definirAvulsasFixas_() {
  var itens=[];
  Object.keys(SABORES_PERMITIDOS).forEach(function(flavorId) {
    var categoria=SABORES_FIT_IDS_[flavorId]?'Linha Fit':'Tradicional';
    var tamanhos=categoria==='Linha Fit'?['300g']:['350g','500g'];
    tamanhos.forEach(function(tamanho) {
      var precoBase=categoria==='Linha Fit'?26:(tamanho==='500g'?25:20);
      itens.push({id:'avulsa-'+flavorId+'-'+tamanho,tipo:'AVULSA',
        nome:SABORES_PERMITIDOS[flavorId],categoria:categoria,tamanho:tamanho,
        quantidade:1,preco:precoBase,ativo:true,flavorId:flavorId});
    });
  });
  return itens;
}
var CATALOGO_ITENS_FIXOS_ = CATALOGO_COMBOS_FIXOS_.concat(definirAvulsasFixas_());

function inserirItensCatalogo_(aba,itens) {
  if(!itens.length)return;
  var inicio=aba.getLastRow()+1,agora=new Date();
  /* Cria as caixas de seleção antes de gravar os valores; assim o estado
     Ativo/Inativo dos registros é preservado como booleano. */
  aba.getRange(inicio,8,itens.length,1).insertCheckboxes();
  aba.getRange(inicio,1,itens.length,GESTAO.CATALOG_HEADERS.length).setValues(
    itens.map(function(item){return [item.id,item.tipo,item.nome,item.categoria,item.tamanho,item.quantidade,item.preco,item.ativo,agora];})
  );
  aba.getRange(inicio,7,itens.length,1).setNumberFormat('"R$" #,##0.00');
}
function garantirCatalogo_(planilha) {
  var ss=planilha||planilhaGestao_();
  var aba=ss.getSheetByName(GESTAO.SHEETS.CATALOG)||ss.insertSheet(GESTAO.SHEETS.CATALOG);
  if(aba.getLastRow()===0) {
    aba.getRange(1,1,1,GESTAO.CATALOG_HEADERS.length).setValues([GESTAO.CATALOG_HEADERS]);
    aba.setFrozenRows(1);
    aba.getRange(1,1,1,GESTAO.CATALOG_HEADERS.length).setFontWeight('bold');
    inserirItensCatalogo_(aba,CATALOGO_ITENS_FIXOS_);
    aba.autoResizeColumns(1,GESTAO.CATALOG_HEADERS.length);
    return aba;
  }
  var cabecalhos=aba.getRange(1,1,1,GESTAO.CATALOG_HEADERS.length).getValues()[0];
  if(cabecalhos.join('|')!==GESTAO.CATALOG_HEADERS.join('|')) {
    throw new Error('A aba Catalogo existe, mas seus cabeçalhos não correspondem ao formato esperado. Os dados existentes foram preservados.');
  }
  if(aba.getLastRow()===1) {
    inserirItensCatalogo_(aba,CATALOGO_ITENS_FIXOS_);
    aba.autoResizeColumns(1,GESTAO.CATALOG_HEADERS.length);
    return aba;
  }
  /* Migração segura: cada novo registro herda o preço e disponibilidade do
     perfil antigo correspondente, sem sobrescrever linhas já existentes. */
  var ultima=aba.getLastRow();
  var linhas=aba.getRange(2,1,ultima-1,GESTAO.CATALOG_HEADERS.length).getValues();
  var existentes={},porId={};
  linhas.forEach(function(linha) {
    var id=String(linha[0]||'');
    if(id){existentes[id]=true;porId[id]=linha;}
  });
  var novos=CATALOGO_ITENS_FIXOS_.filter(function(item){return !existentes[item.id];}).map(function(item) {
    var copia=Object.assign({},item);
    if(copia.tipo==='AVULSA') {
      var legado=CATALOGO_LEGADO_AVULSAS_[copia.categoria+'|'+copia.tamanho];
      var linhaLegada=legado&&porId[legado.id];
      if(linhaLegada) {
        var precoLegado=numeroSeguro_(linhaLegada[6]);
        if(isFinite(precoLegado)&&precoLegado>0&&precoLegado<=9999.99)copia.preco=precoLegado;
        copia.ativo=linhaLegada[7]===true;
      }
    }
    return copia;
  });
  inserirItensCatalogo_(aba,novos);
  return aba;
}
function lerCatalogo_() {
  var aba=garantirCatalogo_();
  aplicarProgramacoesCatalogoPendentes_(aba);
  var ultima=aba.getLastRow();
  if(ultima<2)throw new Error('O catálogo ainda não possui produtos cadastrados.');
  var linhas=aba.getRange(2,1,ultima-1,GESTAO.CATALOG_HEADERS.length).getValues(),porId={};
  linhas.forEach(function(linha) {
    var id=String(linha[0]||'');
    if(!id)return;
    if(porId[id])throw new Error('Há um identificador duplicado na aba Catalogo: '+id);
    var preco=numeroSeguro_(linha[6]);
    if(!isFinite(preco)||preco<=0||preco>9999.99)throw new Error('O preço cadastrado para '+id+' é inválido.');
    porId[id]={id:id,tipo:String(linha[1]||''),nome:String(linha[2]||''),categoria:String(linha[3]||''),
      tamanho:String(linha[4]||''),quantidade:Number(linha[5]||0),preco:preco,ativo:linha[7]===true,
      atualizadoEm:formatarDataPainel_(linha[8])};
  });
  return CATALOGO_ITENS_FIXOS_.map(function(definicao) {
    var item=porId[definicao.id];
    if(!item)throw new Error('O item '+definicao.id+' não foi encontrado na aba Catalogo.');
    if(item.tipo!==definicao.tipo||item.categoria!==definicao.categoria||item.tamanho!==definicao.tamanho||item.quantidade!==definicao.quantidade) {
      throw new Error('A estrutura do item '+definicao.id+' foi alterada indevidamente na aba Catalogo.');
    }
    return item;
  });
}
function obterItemCatalogo_(id) {
  var item=lerCatalogo_().filter(function(x){return x.id===String(id||'');})[0];
  return item||null;
}
function obterCatalogoAdmin_(){return lerCatalogo_();}
function obterCatalogoPublico_() {
  var itens=lerCatalogo_();
  return {ok:true,apiVersion:TEMPERO_API_VERSION,catalogVersion:2,
    combos:itens.filter(function(item){return item.tipo==='COMBO';}).map(function(item){return {id:item.id,price:item.preco,active:item.ativo};}),
    avulsas:itens.filter(function(item){return item.tipo==='AVULSA';}).map(function(item) {
      var match=item.id.match(/^avulsa-(f[0-9]+)-(350g|500g|300g)$/);
      return {id:item.id,flavorId:match?match[1]:'',category:item.categoria,size:item.tamanho,price:item.preco,active:item.ativo};
    })
  };
}
function atualizarCatalogoAdmin_(payload,sessao) {
  var id=String(payload&&payload.id||'');
  var definicao=CATALOGO_ITENS_FIXOS_.filter(function(item){return item.id===id;})[0];
  if(!definicao)throw new Error('Produto não encontrado no catálogo permitido.');
  var preco=numeroSeguro_(payload.price);
  if(!isFinite(preco)||preco<0.01||preco>9999.99)throw new Error('Informe um preço entre R$ 0,01 e R$ 9.999,99.');
  if(typeof payload.active!=='boolean')throw new Error('Informe se o item ficará ativo ou inativo.');
  var catalogo=lerCatalogo_();
  if(definicao.tipo==='COMBO'&&payload.active===false) {
    var ativos=catalogo.filter(function(item){return item.tipo==='COMBO'&&item.ativo&&item.id!==id;});
    if(!ativos.length)throw new Error('Mantenha pelo menos um combo ativo para que os clientes possam montar pedidos.');
  }
  var aba=garantirCatalogo_(),ultima=aba.getLastRow(),ids=aba.getRange(2,1,ultima-1,1).getValues(),linha=-1;
  for(var i=0;i<ids.length;i++)if(String(ids[i][0])===id){linha=i+2;break;}
  if(linha<2)throw new Error('A linha do produto não foi encontrada na aba Catalogo.');
  var anterior=aba.getRange(linha,7,1,3).getValues()[0],agora=new Date();
  abaGestao_(GESTAO.SHEETS.CATALOG_HISTORY).appendRow([criarIdUnico_('CAT-'),id,agora,Number(anterior[0]||0),preco,anterior[1]===true,payload.active,limparCampo_(sessao&&sessao.name,80)||'Painel administrativo']);
  aba.getRange(linha,7,1,3).setValues([[preco,payload.active,agora]]);
  return {ok:true,item:{id:id,price:preco,active:payload.active},message:'Preço e disponibilidade de '+definicao.nome+' atualizados com sucesso.'};
}

function configurarSistemaAvaliacoes() {
  var base = configurarSistemaAvaliacoesBase_();
  var planilha = SpreadsheetApp.openById(
    PropertiesService.getScriptProperties().getProperty(CONFIG.SPREADSHEET_PROPERTY)
  );
  configurarAbasGestao_(planilha);
  var resultado = {
    ok: true,
    spreadsheetUrl: planilha.getUrl(),
    sheetName: CONFIG.SHEET_NAME,
    message: 'Planilha central configurada. A aba Avaliacoes foi preservada e as abas de gestão foram adicionadas.'
  };
  Logger.log(JSON.stringify(resultado));
  return resultado;
}

function configurarAbasGestao_(planilha) {
  var definicoes = [
    [GESTAO.SHEETS.ORDERS,GESTAO.ORDER_HEADERS],
    [GESTAO.SHEETS.ITEMS,GESTAO.ITEM_HEADERS],
    [GESTAO.SHEETS.CLIENTS,GESTAO.CLIENT_HEADERS],
    [GESTAO.SHEETS.HISTORY,GESTAO.HISTORY_HEADERS],
    [GESTAO.SHEETS.NOTIFICATIONS,GESTAO.NOTIFICATION_HEADERS],
    [GESTAO.SHEETS.SETTINGS,GESTAO.SETTINGS_HEADERS],
    [GESTAO.SHEETS.SHIPPING,GESTAO.SHIPPING_HEADERS],
    [GESTAO.SHEETS.PRODUCTS,GESTAO.PRODUCT_HEADERS],
    [GESTAO.SHEETS.CATALOG,GESTAO.CATALOG_HEADERS],
    [GESTAO.SHEETS.USERS,GESTAO.USER_HEADERS],
    [GESTAO.SHEETS.CATALOG_HISTORY,GESTAO.CATALOG_HISTORY_HEADERS],
    [GESTAO.SHEETS.CATALOG_SCHEDULE,GESTAO.CATALOG_SCHEDULE_HEADERS]
  ];
  definicoes.forEach(function(item) {
    var aba = planilha.getSheetByName(item[0]) || planilha.insertSheet(item[0]);
    if (aba.getLastRow() === 0) {
      aba.getRange(1,1,1,item[1].length).setValues([item[1]]);
      aba.setFrozenRows(1);
      aba.getRange(1,1,1,item[1].length).setFontWeight('bold');
      aba.autoResizeColumns(1,item[1].length);
    }
  });

  var fretes = planilha.getSheetByName(GESTAO.SHEETS.SHIPPING);
  if (fretes.getLastRow() < 2) {
    fretes.getRange(2,1,FRETES_INICIAIS_.length,3)
      .setValues(FRETES_INICIAIS_.map(function(x){ return [x[0],x[1],true]; }));
  }

  var settings = planilha.getSheetByName(GESTAO.SHEETS.SETTINGS);
  if (settings.getLastRow() < 2) {
    var agora = new Date();
    settings.getRange(2,1,6,3).setValues([
      ['fuso_horario','America/Bahia',agora],
      ['dia_entrega','Sábado',agora],
      ['dia_corte','Sexta-feira',agora],
      ['horario_corte','23:59',agora],
      ['horario_abertura','08:00',agora],
      ['horario_fechamento','17:00',agora]
    ]);
  }

  var produtos = planilha.getSheetByName(GESTAO.SHEETS.PRODUCTS);
  if (produtos.getLastRow() < 2) {
    var fitIds = SABORES_FIT_IDS_;
    var ids = Object.keys(SABORES_PERMITIDOS);
    produtos.getRange(2,1,ids.length,4).setValues(ids.map(function(id) {
      return [id,SABORES_PERMITIDOS[id],fitIds[id] ? 'Linha Fit' : 'Tradicional',true];
    }));
  }
  garantirCatalogo_(planilha);
}

/**
 * Defina uma senha administrativa manualmente pelo editor do Apps Script.
 * Recomendado: senha única com pelo menos 8 caracteres, letras e números.
 * Não compartilhe a senha em chats, logs ou arquivos do repositório.
 */
/**
 * Gere a senha do painel executando esta função uma única vez no editor.
 * Copie o valor exibido no Registro de execução e guarde-o em local seguro.
 */
function gerarSenhaPainelTempero() {
  var senha=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
  definirSenhaPainelTempero(senha);
  Logger.log('SENHA DO PAINEL (copie e guarde): '+senha);
  return senha;
}
function validarSenhaAdmin_(senha) {
  var valor = String(senha || '');
  if (valor.length < 8 || valor.length > 128) {
    throw new Error('A senha deve ter entre 8 e 128 caracteres.');
  }
  if (!/[A-Za-z]/.test(valor) || !/[0-9]/.test(valor)) {
    throw new Error('Use pelo menos uma letra e um número na senha.');
  }
  return valor;
}

function invalidarSessoesAdmin_() {
  var props = PropertiesService.getScriptProperties();
  var atual = Number(props.getProperty(GESTAO.ADMIN_SESSION_VERSION_PROPERTY) || '1');
  if (!isFinite(atual) || atual < 1) atual = 1;
  props.setProperty(GESTAO.ADMIN_SESSION_VERSION_PROPERTY, String(atual + 1));
}

function definirSenhaPainelTempero(senha) {
  var valor = validarSenhaAdmin_(senha);
  PropertiesService.getScriptProperties().setProperty(GESTAO.ADMIN_SECRET_PROPERTY,valor);
  invalidarSessoesAdmin_();
  return 'Senha administrativa configurada com sucesso.';
}

/**
 * Gere um código temporário no editor do Apps Script para cadastrar ou redefinir
 * a senha principal pelo painel. Só quem tem acesso de editor ao projeto pode gerar o código.
 * O código aparece no Registro de execução, vale por 10 minutos e só pode ser usado uma vez.
 */
function gerarCodigoConfiguracaoSenhaPainel() {
  var codigo=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
  var props=PropertiesService.getScriptProperties();
  props.setProperty(GESTAO.ADMIN_SETUP_CODE_HASH_PROPERTY,hashChaveEquipe_(codigo));
  props.setProperty(GESTAO.ADMIN_SETUP_CODE_EXPIRES_PROPERTY,String(Date.now()+10*60*1000));
  Logger.log('CÓDIGO TEMPORÁRIO PARA CADASTRAR/REDEFINIR A SENHA DO PAINEL (válido por 10 minutos): '+codigo);
  return 'Código temporário gerado. Copie-o no Registro de execução e informe-o no painel em até 10 minutos.';
}

function configurarSenhaInicialAdmin_(params) {
  var operationId=String(params&&params.operationId||''),cache=CacheService.getScriptCache();
  var cacheKey='temp-admin-op:'+operationId;
  var resultado;
  try {
    if(!/^[A-Fa-f0-9-]{20,50}$/.test(operationId))throw new Error('Identificação da operação inválida.');
    var payload=JSON.parse(String(params.payload||'{}'));
    var senha=validarSenhaAdmin_(payload.newPassword);
    var codigo=String(payload.setupCode||'').trim();
    if(!/^[A-Fa-f0-9]{64}$/.test(codigo))throw new Error('Informe o código temporário completo gerado no Apps Script.');
    var lock=LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var props=PropertiesService.getScriptProperties();
      var hashSalvo=props.getProperty(GESTAO.ADMIN_SETUP_CODE_HASH_PROPERTY)||'';
      var expiraEm=Number(props.getProperty(GESTAO.ADMIN_SETUP_CODE_EXPIRES_PROPERTY)||0);
      if(!hashSalvo||!expiraEm||Date.now()>expiraEm)throw new Error('O código temporário expirou ou já foi utilizado. Gere outro no Apps Script.');
      if(!compararSeguro_(hashChaveEquipe_(codigo),hashSalvo))throw new Error('Código temporário incorreto. Confira o Registro de execução.');
      props.deleteProperty(GESTAO.ADMIN_SETUP_CODE_HASH_PROPERTY);
      props.deleteProperty(GESTAO.ADMIN_SETUP_CODE_EXPIRES_PROPERTY);
      definirSenhaPainelTempero(senha);
      resultado={ok:true,passwordChanged:true,passwordSetup:true,message:'Senha cadastrada com sucesso. Agora entre no painel com a nova senha.'};
    } finally {
      if(lock.hasLock())lock.releaseLock();
    }
  } catch(erro) {
    resultado={ok:false,passwordSetup:true,message:limparCampo_(erro&&erro.message,180)||'Não foi possível cadastrar a senha.'};
  }
  try{cache.put(cacheKey,JSON.stringify(resultado),300);}catch(ignorar){}
  return respostaTexto_(resultado);
}

function doGet(e) {
  var params = e && e.parameter ? e.parameter : {};
  var action = String(params.action || 'list');
  var callback = params.callback || '';
  try {
    if (action === 'health') return resposta_(callback, obterSaudeApi_());
    if (action === 'catalog') return resposta_(callback, obterCatalogoPublico_());
    if (action === 'orderCheck') {
      var reviewId = String(params.reviewOrderId || '');
      return resposta_(callback,{ok:true,exists:pedidoExistePorCodigoAvaliacao_(reviewId)});
    }
    if (action === 'firstOrderCheck') {
      var telefone = String(params.phone || '').replace(/\D/g,'');
      if (telefone.length < 10 || telefone.length > 13) {
        return resposta_(callback,{ok:false,message:'Informe um telefone válido com DDD.'});
      }
      limitarConsultaFretePrimeiroPedido_(telefone);
      return resposta_(callback,{ok:true,eligible:!telefoneTemPedidoRegistrado_(telefone)});
    }
    if (action === 'adminChallenge') return criarDesafioAdmin_(callback,params);
    if (action === 'adminLogin') return autenticarAdmin_(params);
    if (action === 'adminData') {
      var sessaoData=obterSessaoAdmin_(params.token);
      if (!sessaoData) return resposta_(callback,{ok:false,code:'SESSION_INVALID',message:'Sessão inválida ou expirada.'});
      return resposta_(callback,obterDadosPainelAdmin_(sessaoData));
    }
    if (action === 'adminReport') {
      var sessaoRelatorio=exigirPermissaoAdmin_(params.token,'reports');
      return resposta_(callback,obterRelatorioAdmin_(params,sessaoRelatorio));
    }
    if (action === 'adminOperation') {
      var opId = String(params.operationId || '');
      var op = /^[A-Fa-f0-9-]{20,50}$/.test(opId)
        ? CacheService.getScriptCache().get('temp-admin-op:'+opId) : null;
      var resultado = op ? JSON.parse(op) : {ok:false,pending:true,message:'Operação ainda não confirmada pelo servidor.'};
      // Cadastro ou troca de senha revoga a sessão ou ocorre antes do primeiro login.
      // O ID aleatório da operação permite consultar o resultado por apenas cinco minutos.
      if (!validarSessaoAdmin_(params.token) && !(resultado && (resultado.passwordChanged === true || resultado.passwordSetup === true || resultado.staffKeyChanged === true))) {
        return resposta_(callback,{ok:false,code:'SESSION_INVALID',message:'Sessão inválida ou expirada.'});
      }
      return resposta_(callback,resultado);
    }
    return doGetAvaliacoes_(e);
  } catch (erro) {
    return resposta_(callback,{
      ok:false,
      code:'BACKEND_ERROR',
      message:mensagemPublicaBackend_(erro)
    });
  }
}

function obterSaudeApi_() {
  var props = PropertiesService.getScriptProperties();
  var spreadsheetId = props.getProperty(CONFIG.SPREADSHEET_PROPERTY) || '';
  var adminSecret = props.getProperty(GESTAO.ADMIN_SECRET_PROPERTY) || '';
  var requiredSheets = [CONFIG.SHEET_NAME].concat(Object.keys(GESTAO.SHEETS).map(function(key) {
    return GESTAO.SHEETS[key];
  }));
  var missingSheets = [];
  var spreadsheetAccessible = false;
  var spreadsheetError = '';

  if (spreadsheetId) {
    try {
      var planilha = SpreadsheetApp.openById(spreadsheetId);
      spreadsheetAccessible = true;
      configurarAbasGestao_(planilha);
      garantirCatalogo_(planilha);
      missingSheets = requiredSheets.filter(function(name) {
        return !planilha.getSheetByName(name);
      });
    } catch (erro) {
      spreadsheetError = 'O Apps Script não conseguiu abrir a planilha configurada. Confira a autorização da conta proprietária.';
    }
  }

  return {
    ok:true,
    service:'Tempero da Ilma',
    apiVersion:TEMPERO_API_VERSION,
    adminConfigured:Boolean(adminSecret),
    spreadsheetConfigured:Boolean(spreadsheetId),
    spreadsheetAccessible:spreadsheetAccessible,
    missingSheets:missingSheets,
    spreadsheetError:spreadsheetError
  };
}

function verificarConfiguracaoPainelTempero() {
  var diagnostico = obterSaudeApi_();
  Logger.log(JSON.stringify(diagnostico));
  return diagnostico;
}

function mensagemPublicaBackend_(erro) {
  var mensagem = String(erro && erro.message || '').trim();
  if (/permission|authorization|permissão|autorização|access denied/i.test(mensagem)) {
    return 'O Apps Script não tem autorização para acessar um recurso necessário. Confira a conta proprietária e as permissões da planilha.';
  }
  return mensagem.slice(0,220) || 'O Apps Script encontrou um erro interno ao processar a solicitação.';
}

function doPost(e) {
  var params = e && e.parameter ? e.parameter : {};
  var action = String(params.action || '');
  if (action === 'registerOrder') return registrarPedidoPublico_(params);
  if (action === 'adminSetupPassword') return configurarSenhaInicialAdmin_(params);
  if (action === 'adminUpdateStatus') return executarOperacaoAdmin_(params,'status');
  if (action === 'adminMarkNotification') return executarOperacaoAdmin_(params,'notification');
  if (action === 'adminChangePassword') return executarOperacaoAdmin_(params,'password');
  if (action === 'adminChangeStaffKey') return executarOperacaoAdmin_(params,'staffKey');
  if (action === 'adminSaveCatalog') return executarOperacaoAdmin_(params,'catalog');
  if (action === 'adminCreateStaff') return executarOperacaoAdmin_(params,'createStaff');
  if (action === 'adminToggleStaff') return executarOperacaoAdmin_(params,'toggleStaff');
  if (action === 'adminResetStaffKey') return executarOperacaoAdmin_(params,'resetStaffKey');
  if (action === 'adminBulkUpdate') return executarOperacaoAdmin_(params,'bulkStatus');
  if (action === 'adminCreateOrder') return executarOperacaoAdmin_(params,'manualOrder');
  if (action === 'adminScheduleCatalog') return executarOperacaoAdmin_(params,'scheduleCatalog');
  return doPostAvaliacoes_(e);
}

function criarDesafioAdmin_(callback,params) {
  var username=limparCampo_(params&&params.username,40).toLowerCase();
  // A conta da equipe autentica pela própria chave e não depende da senha principal.
  if(!username) {
    var secret=PropertiesService.getScriptProperties().getProperty(GESTAO.ADMIN_SECRET_PROPERTY);
    if(!secret) return resposta_(callback,{ok:false,code:'ADMIN_NOT_CONFIGURED',message:'A senha do administrador principal ainda não foi configurada neste projeto do Apps Script.'});
  }
  var nonce=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
  var dados={mode:username?'staff':'master',username:username};
  CacheService.getScriptCache().put('temp-admin-nonce:'+nonce,JSON.stringify(dados),120);
  return resposta_(callback,{ok:true,nonce:nonce,loginMode:dados.mode,apiVersion:TEMPERO_API_VERSION});
}
function autenticarAdmin_(params) {
  var nonce=String(params.nonce||''),proof=String(params.proof||''),username=limparCampo_(params.username,40).toLowerCase();
  var cache=CacheService.getScriptCache(),challengeKey='temp-admin-nonce:'+nonce;
  var raw=cache.get(challengeKey);
  if(!/^[A-Fa-f0-9]{64}$/.test(nonce)||!raw) return resposta_(params.callback,{ok:false,code:'CHALLENGE_EXPIRED',message:'Desafio de autenticação expirado. Tente novamente.'});
  cache.remove(challengeKey);
  var desafio;try{desafio=JSON.parse(raw);}catch(e){desafio={mode:'master',username:''};}
  if(String(desafio.username||'')!==username) return resposta_(params.callback,{ok:false,code:'INVALID_CREDENTIALS',message:'Usuário ou chave de acesso incorretos.'});
  var versaoSessao=String(PropertiesService.getScriptProperties().getProperty(GESTAO.ADMIN_SESSION_VERSION_PROPERTY)||'1');
  var sessao;
  if(desafio.mode==='staff') {
    var usuario=buscarUsuarioEquipe_(username);
    if(!usuario||usuario.ativo!==true) return resposta_(params.callback,{ok:false,code:'INVALID_CREDENTIALS',message:'Usuário ou chave de acesso incorretos.'});
    var esperadoEquipe=Utilities.base64Encode(Utilities.computeHmacSha256Signature(nonce,usuario.hash));
    if(!compararSeguro_(esperadoEquipe,proof)) return resposta_(params.callback,{ok:false,code:'INVALID_CREDENTIALS',message:'Usuário ou chave de acesso incorretos.'});
    sessao={version:versaoSessao,staffSessionVersion:obterVersaoSessaoEquipe_(usuario.id),role:usuario.perfil,userId:usuario.id,name:usuario.nome,username:usuario.usuario};
    var aba=abaGestao_(GESTAO.SHEETS.USERS);
    aba.getRange(usuario.row,8).setValue(new Date());
  } else {
    var secret=PropertiesService.getScriptProperties().getProperty(GESTAO.ADMIN_SECRET_PROPERTY);
    if(!secret) return resposta_(params.callback,{ok:false,code:'ADMIN_NOT_CONFIGURED',message:'A senha do painel ainda não foi configurada no Apps Script.'});
    var esperado=Utilities.base64Encode(Utilities.computeHmacSha256Signature(nonce,secret));
    if(!compararSeguro_(esperado,proof)) return resposta_(params.callback,{ok:false,code:'INVALID_CREDENTIALS',message:'Senha incorreta.'});
    sessao={version:versaoSessao,role:'admin',userId:'master',name:'Administrador',username:'admin'};
  }
  var token=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
  cache.put('temp-admin-session:'+token,JSON.stringify(sessao),21600);
  return resposta_(params.callback,{ok:true,token:token,expiresIn:21600,role:sessao.role,name:sessao.name});
}
function hashChaveEquipe_(chave) {
  var bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(chave),Utilities.Charset.UTF_8);
  return bytes.map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');
}
function buscarUsuarioEquipe_(username) {
  var aba=abaGestao_(GESTAO.SHEETS.USERS),ultima=aba.getLastRow();
  if(ultima<2)return null;
  var linhas=aba.getRange(2,1,ultima-1,GESTAO.USER_HEADERS.length).getValues();
  var alvo=String(username||'').toLowerCase();
  for(var i=0;i<linhas.length;i++) {
    if(String(linhas[i][2]||'').toLowerCase()===alvo) return {
      id:String(linhas[i][0]),nome:String(linhas[i][1]),usuario:String(linhas[i][2]),
      hash:String(linhas[i][3]),perfil:String(linhas[i][4]),ativo:linhas[i][5]===true,row:i+2
    };
  }
  return null;
}

function propriedadeVersaoSessaoEquipe_(userId) {
  var id=String(userId||'').replace(/[^A-Za-z0-9_-]/g,'');
  if(!id)throw new Error('Usuário de equipe não identificado.');
  return GESTAO.STAFF_SESSION_VERSION_PREFIX+id;
}
function obterVersaoSessaoEquipe_(userId) {
  return String(PropertiesService.getScriptProperties().getProperty(propriedadeVersaoSessaoEquipe_(userId))||'1');
}
function invalidarSessoesEquipe_(userId) {
  var props=PropertiesService.getScriptProperties(),key=propriedadeVersaoSessaoEquipe_(userId);
  var atual=Number(props.getProperty(key)||'1');
  if(!isFinite(atual)||atual<1)atual=1;
  props.setProperty(key,String(atual+1));
  return String(atual+1);
}

function compararSeguro_(a,b) {
  a=String(a); b=String(b);
  var tamanho=Math.max(a.length,b.length),diferenca=a.length^b.length;
  for(var i=0;i<tamanho;i++) diferenca |= (a.charCodeAt(i)||0) ^ (b.charCodeAt(i)||0);
  return diferenca===0;
}

function obterSessaoAdmin_(token) {
  if(!/^[A-Fa-f0-9]{64}$/.test(String(token||'')))return null;
  var salvo=CacheService.getScriptCache().get('temp-admin-session:'+String(token));
  var versaoAtual=String(PropertiesService.getScriptProperties().getProperty(GESTAO.ADMIN_SESSION_VERSION_PROPERTY)||'1');
  if(salvo===versaoAtual)return {version:versaoAtual,role:'admin',userId:'master',name:'Administrador',username:'admin'};
  if(!salvo)return null;
  try{
    var sessao=JSON.parse(salvo);
    if(!sessao||String(sessao.version)!==versaoAtual)return null;
    if(sessao.userId&&sessao.userId!=='master'){
      var usuario=buscarUsuarioEquipe_(String(sessao.username||''));
      if(!usuario||usuario.ativo!==true||usuario.id!==sessao.userId)return null;
      if(String(sessao.staffSessionVersion||'1')!==obterVersaoSessaoEquipe_(sessao.userId))return null;
    }
    return sessao;
  }catch(e){return null;}
}
function validarSessaoAdmin_(token) {return Boolean(obterSessaoAdmin_(token));}
function permissaoAdmin_(sessao,capacidade) {
  if(!sessao)return false;
  if(sessao.role==='admin')return true;
  if(capacidade==='staffSelfKey')return Boolean(sessao.userId&&sessao.userId!=='master'&&sessao.username);
  var regras={
    gerente:['dashboard','orders','attendance','kanban','production','reports','catalog','history','print','bulk','manualOrder','schedule','notifications'],
    atendimento:['dashboard','orders','attendance','kanban','history','manualOrder','notifications'],
    cozinha:['dashboard','kanban','production','history','kitchenStatus'],
    entrega:['dashboard','orders','kanban','history','deliveryStatus'],
    cardapio:['dashboard','catalog','schedule']
  };
  return (regras[sessao.role]||[]).indexOf(capacidade)>=0;
}
function exigirPermissaoAdmin_(token,capacidade) {
  var sessao=obterSessaoAdmin_(token);
  if(!sessao)throw new Error('Sessão inválida ou expirada.');
  if(!permissaoAdmin_(sessao,capacidade))throw new Error('Seu perfil não tem permissão para esta funcionalidade.');
  return sessao;
}

function criarIdUnico_(prefixo) {
  return String(prefixo || '') + Utilities.getUuid().replace(/-/g,'').slice(0,18).toUpperCase();
}

function limparCampo_(valor,limite) {
  return String(valor === null || valor === undefined ? '' : valor)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'')
    .trim().slice(0,limite || 250);
}

function numeroSeguro_(valor) {
  var n=Number(valor);
  if (!isFinite(n)) return NaN;
  return Math.round(n*100)/100;
}

function arredondarDinheiro_(valor) {
  return Math.round(Number(valor)*100)/100;
}

function planilhaGestao_() {
  var id=PropertiesService.getScriptProperties().getProperty(CONFIG.SPREADSHEET_PROPERTY);
  if (!id) throw new Error('Execute configurarSistemaAvaliacoes antes de usar o painel.');
  return SpreadsheetApp.openById(id);
}

function abaGestao_(nome) {
  var aba=planilhaGestao_().getSheetByName(nome);
  if (!aba) throw new Error('A aba '+nome+' não existe. Execute configurarSistemaAvaliacoes novamente.');
  return aba;
}

function linhaPedidoPorId_(orderId) {
  var aba=abaGestao_(GESTAO.SHEETS.ORDERS);
  var ultima=aba.getLastRow();
  if (ultima<2) return null;
  var encontrados=aba.getRange(2,1,ultima-1,1).getValues();
  for(var i=0;i<encontrados.length;i++) {
    if(String(encontrados[i][0])===String(orderId)) return {sheet:aba,row:i+2};
  }
  return null;
}

function pedidoExistePorCodigoAvaliacao_(reviewId) {
  if (!/^[A-Fa-f0-9]{24}$/.test(String(reviewId || ''))) return false;
  var aba=abaGestao_(GESTAO.SHEETS.ORDERS);
  var ultima=aba.getLastRow();
  if(ultima<2) return false;
  var valores=aba.getRange(2,2,ultima-1,1).getValues();
  return valores.some(function(l){return String(l[0])===String(reviewId);});
}

function pedidoPodeSerAvaliado_(reviewId) {
  if(!pedidoExistePorCodigoAvaliacao_(reviewId)) return false;
  var aba=abaGestao_(GESTAO.SHEETS.ORDERS);
  var ultima=aba.getLastRow();
  var valores=aba.getRange(2,1,ultima-1,5).getValues();
  for(var i=0;i<valores.length;i++) {
    if(String(valores[i][1])===String(reviewId)) return String(valores[i][4])==='Entregue';
  }
  return false;
}

function taxaEntregaBairro_(bairro) {
  var aba=abaGestao_(GESTAO.SHEETS.SHIPPING);
  var ultima=aba.getLastRow();
  if(ultima<2) return null;
  var linhas=aba.getRange(2,1,ultima-1,3).getValues();
  for(var i=0;i<linhas.length;i++) {
    if(String(linhas[i][0])===String(bairro) && linhas[i][2]!==false) return numeroSeguro_(linhas[i][1]);
  }
  return null;
}

function telefoneTemPedidoRegistrado_(telefone) {
  var normalizado=String(telefone||'').replace(/\D/g,'');
  if(normalizado.length<10 || normalizado.length>13) return true;

  var pedidos=abaGestao_(GESTAO.SHEETS.ORDERS),ultimaPedido=pedidos.getLastRow();
  if(ultimaPedido>=2) {
    var telefones=pedidos.getRange(2,7,ultimaPedido-1,1).getValues();
    for(var i=0;i<telefones.length;i++) {
      if(String(telefones[i][0]||'').replace(/\D/g,'')===normalizado) return true;
    }
  }

  // A aba Clientes também protege registros anteriores já consolidados.
  var clientes=abaGestao_(GESTAO.SHEETS.CLIENTS),ultimaCliente=clientes.getLastRow();
  if(ultimaCliente>=2) {
    var registros=clientes.getRange(2,1,ultimaCliente-1,10).getValues();
    for(var j=0;j<registros.length;j++) {
      if(String(registros[j][0]||'').replace(/\D/g,'')===normalizado) return true;
    }
  }
  return false;
}

function limitarConsultaFretePrimeiroPedido_(telefone) {
  var bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(telefone),Utilities.Charset.UTF_8);
  var hash=bytes.map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('').slice(0,24);
  var chave='temp-first-order-check:'+hash;
  var cache=CacheService.getScriptCache();
  var atual=Number(cache.get(chave)||0);
  if(atual>=12) throw new Error('Muitas consultas para este telefone. Aguarde alguns minutos e tente novamente.');
  cache.put(chave,String(atual+1),900);
}

function validarPedidoPublico_(payload) {
  if(!payload || typeof payload!=='object') throw new Error('Pedido inválido.');
  var orderId=limparCampo_(payload.orderId,60);
  var reviewId=String(payload.reviewOrderId || '');
  if(!/^TI-[0-9]{6}-[A-F0-9]{10}$/.test(orderId) || !/^[A-F0-9]{24}$/.test(reviewId)) {
    throw new Error('Identificação do pedido inválida.');
  }
  var cliente=payload.customer || {};
  var nome=limparCampo_(cliente.name,100);
  var telefone=String(cliente.phone || '').replace(/\D/g,'');
  var bairro=limparCampo_(cliente.bairro,100);
  var cep=limparCampo_(cliente.cep,9);
  var rua=limparCampo_(cliente.rua,150);
  var numero=limparCampo_(cliente.numero,30);
  if(!nome || telefone.length<10 || telefone.length>13 || !bairro || !rua || !numero || (cep && !/^\\d{5}-?\\d{3}$/.test(cep))) {
    throw new Error('Dados do cliente ou endereço incompletos.');
  }
  var combos=Array.isArray(payload.combos)?payload.combos:[];
  var avulsas=Array.isArray(payload.avulsas)?payload.avulsas:[];
  if(!combos.length || combos.length>20 || avulsas.length>50) {
    throw new Error('O pedido precisa ter ao menos um combo e respeitar os limites de itens.');
  }

  var subtotal=0;
  var itens=[];
  combos.forEach(function(item) {
    var comboId=String(item && item.comboId || '');
    var comboBase=COMBOS_PERMITIDOS_[comboId];
    var comboCatalogo=obterItemCatalogo_(comboId);
    if(!comboBase||!comboCatalogo||comboCatalogo.ativo!==true) throw new Error('Um dos combos não está cadastrado ou está indisponível.');
    var combo={name:comboBase.name,qty:comboBase.qty,type:comboBase.type,price:comboCatalogo.preco};
    var flavors=item.flavors && typeof item.flavors==='object'?item.flavors:{};
    var quantidade=0;
    Object.keys(flavors).forEach(function(id) {
      var qtd=Number(flavors[id]);
      if(!Object.prototype.hasOwnProperty.call(SABORES_PERMITIDOS,id) || !Number.isInteger(qtd) || qtd<1 || qtd>combo.qty) {
        throw new Error('Há sabores ou quantidades inválidas no combo.');
      }
      if(combo.type==='Linha Fit' && !SABORES_FIT_IDS_[id]) throw new Error('O combo Fit contém um sabor incompatível.');
      if(combo.type==='Tradicional' && SABORES_FIT_IDS_[id]) throw new Error('O combo tradicional contém um sabor incompatível.');
      quantidade+=qtd;
    });
    if(quantidade!==combo.qty) throw new Error('A quantidade de sabores do combo não confere.');
    var obs=limparCampo_(item.obs,120);
    var resumoSabores=[];
    Object.keys(flavors).forEach(function(id) { resumoSabores.push(Number(flavors[id])+'x '+SABORES_PERMITIDOS[id]); });
    itens.push({
      kind:'Combo',reference:String(item.comboId),name:combo.name,
      flavorSummary:resumoSabores.join(', '),
      size:combo.type==='Linha Fit'?'300g':(String(item.comboId).indexOf('500g')>=0?'500g':'350g'),
      quantity:combo.qty,unitPrice:arredondarDinheiro_(combo.price/combo.qty),
      total:combo.price,obs:obs
    });
    subtotal+=combo.price;
  });

  avulsas.forEach(function(item) {
    var id=String(item && item.flavorId || '');
    var sabor=SABORES_PERMITIDOS[id];
    var tamanho=String(item && item.size || '');
    var qtd=Number(item && item.quantity);
    var categoriaAvulsa=SABORES_FIT_IDS_[id]?'Linha Fit':'Tradicional';
    if(SABORES_FIT_IDS_[id] && tamanho!=='300g') throw new Error('O tamanho da marmita Fit é inválido.');
    if(!SABORES_FIT_IDS_[id] && tamanho==='300g') throw new Error('O tamanho da marmita tradicional é inválido.');
    var catalogoId='avulsa-'+id+'-'+tamanho;
    var avulsaCatalogo=obterItemCatalogo_(catalogoId);
    if(!sabor||!avulsaCatalogo||avulsaCatalogo.id!==catalogoId||avulsaCatalogo.tipo!=='AVULSA'||avulsaCatalogo.ativo!==true||avulsaCatalogo.tamanho!==tamanho||!Number.isInteger(qtd)||qtd<1||qtd>99) {
      throw new Error('Uma das marmitas avulsas é inválida ou está indisponível.');
    }
    var unit=avulsaCatalogo.preco,line=arredondarDinheiro_(unit*qtd);
    itens.push({kind:'Avulsa',reference:id,name:sabor,flavorSummary:sabor,size:tamanho,
      quantity:qtd,unitPrice:unit,total:line,obs:''});
    subtotal+=line;
  });

  subtotal=arredondarDinheiro_(subtotal);
  var freteNormal=taxaEntregaBairro_(bairro);
  var solicitouFreteGratis=payload.firstOrderFreeShipping===true;
  var freteGratisPrimeiroPedido=solicitouFreteGratis && !telefoneTemPedidoRegistrado_(telefone);
  var frete=freteGratisPrimeiroPedido ? 0 : freteNormal;
  var freteInformado=numeroSeguro_(payload.shippingFee);
  if(freteNormal===null || (solicitouFreteGratis && !freteGratisPrimeiroPedido) ||
     !isFinite(freteInformado) || Math.abs(frete-freteInformado)>0.01) {
    throw new Error('O frete informado não confere ou o benefício de primeiro pedido não está disponível para este telefone.');
  }
  var subtotalInformado=numeroSeguro_(payload.subtotal);
  var totalInformado=numeroSeguro_(payload.total);
  if(!isFinite(subtotalInformado) || Math.abs(subtotal-subtotalInformado)>0.01 ||
     !isFinite(totalInformado) || Math.abs(arredondarDinheiro_(subtotal+frete)-totalInformado)>0.01) {
    throw new Error('Os valores do pedido não conferem. Atualize o carrinho e tente novamente.');
  }
  var pagamento=limparCampo_(payload.payment,40);
  if(['Pix','Cartão de Débito','Cartão de Crédito','Dinheiro'].indexOf(pagamento)<0) throw new Error('Forma de pagamento inválida.');
  return {
    orderId:orderId,reviewId:reviewId,customer:{
      name:nome,phone:telefone,cep:cep,rua:rua,numero:numero,
      comp:limparCampo_(cliente.comp,100),bairro:bairro,cidade:'Salvador - BA'
    },
    notificationsOptIn:payload.notificationsOptIn===true,
    payment:pagamento,troco:limparCampo_(payload.changeFor,40),
    observations:limparCampo_(payload.observations,500),
    subtotal:subtotal,shipping:frete,total:arredondarDinheiro_(subtotal+frete),
    firstOrderFreeShipping:freteGratisPrimeiroPedido,
    deliveryDate:dataEntregaSabadoServidor_(),items:itens
  };
}

function registrarPedidoPublico_(params) {
  var lock=LockService.getScriptLock();
  try {
    var text=String(params.payload || '');
    if(!text || text.length>18000) throw new Error('Dados do pedido inválidos.');
    var payload=JSON.parse(text);
    lock.waitLock(10000);
    // Revalidar dentro do mesmo bloqueio usado pela edição do catálogo evita
    // aceitar preço antigo se o painel atualizar o item durante o checkout.
    var pedido=validarPedidoPublico_(payload);
    if(pedidoExistePorCodigoAvaliacao_(pedido.reviewId)) {
      return respostaTexto_({ok:true,duplicate:true,orderId:pedido.orderId});
    }
    if(pedidoExistePorId_(pedido.orderId)) throw new Error('Este número de pedido já foi utilizado. Atualize a página e tente novamente.');
    if(pedido.firstOrderFreeShipping && telefoneTemPedidoRegistrado_(pedido.customer.phone)) {
      throw new Error('Este telefone já possui pedido registrado. O frete grátis de primeira compra não está mais disponível.');
    }
    validarLimiteRegistroPedido_(pedido.customer.phone);

    var agora=new Date();
    var status=STATUS_INICIAL_PEDIDO_;
    var orders=abaGestao_(GESTAO.SHEETS.ORDERS);
    orders.appendRow([
      pedido.orderId,pedido.reviewId,agora,agora,status,protegerTextoPlanilha_(pedido.customer.name),
      pedido.customer.phone,pedido.notificationsOptIn,pedido.customer.cep,
      protegerTextoPlanilha_(pedido.customer.rua),protegerTextoPlanilha_(pedido.customer.numero),
      protegerTextoPlanilha_(pedido.customer.comp),protegerTextoPlanilha_(pedido.customer.bairro),pedido.payment,
      protegerTextoPlanilha_(pedido.troco),protegerTextoPlanilha_(pedido.observations),pedido.subtotal,pedido.shipping,pedido.total,
      pedido.deliveryDate,pedido.customer.cidade
    ]);

    var itemRows=pedido.items.map(function(item) {
      return [
        pedido.orderId,item.kind,item.reference,item.name,item.flavorSummary,item.size,
        item.quantity,item.unitPrice,item.total,protegerTextoPlanilha_(item.obs)
      ];
    });
    if(itemRows.length) {
      var abaItens=abaGestao_(GESTAO.SHEETS.ITEMS);
      abaItens.getRange(abaItens.getLastRow()+1,1,itemRows.length,GESTAO.ITEM_HEADERS.length).setValues(itemRows);
    }

    registrarOuAtualizarCliente_(pedido,agora);
    abaGestao_(GESTAO.SHEETS.HISTORY).appendRow([
      criarIdUnico_('HIS-'),pedido.orderId,agora,'',status,'Pedido registrado pelo cardápio digital','Sistema'
    ]);
    return respostaTexto_({ok:true,orderId:pedido.orderId});
  } catch(erro) {
    return respostaTexto_({ok:false,message:limparCampo_(erro && erro.message,180) || 'Não foi possível registrar o pedido.'});
  } finally {
    try { if(lock.hasLock()) lock.releaseLock(); } catch(ignorar) {}
  }
}

function registrarOuAtualizarCliente_(pedido,agora) {
  var aba=abaGestao_(GESTAO.SHEETS.CLIENTS);
  var telefone=pedido.customer.phone,ultima=aba.getLastRow(),row=null;
  if(ultima>=2) {
    var nums=aba.getRange(2,1,ultima-1,1).getValues();
    for(var i=0;i<nums.length;i++) if(String(nums[i][0])===telefone) {row=i+2;break;}
  }
  if(row) {
    var atual=aba.getRange(row,1,12).getValues()[0];
    aba.getRange(row,2,1,11).setValues([[
      protegerTextoPlanilha_(pedido.customer.name),pedido.customer.cep,protegerTextoPlanilha_(pedido.customer.rua),protegerTextoPlanilha_(pedido.customer.numero),
      protegerTextoPlanilha_(pedido.customer.comp),protegerTextoPlanilha_(pedido.customer.bairro),atual[7] || agora,agora,
      Number(atual[9]||0)+1,arredondarDinheiro_(Number(atual[10]||0)+pedido.total),
      pedido.notificationsOptIn===true
    ]]);
  } else {
    aba.appendRow([
      telefone,protegerTextoPlanilha_(pedido.customer.name),pedido.customer.cep,protegerTextoPlanilha_(pedido.customer.rua),
      protegerTextoPlanilha_(pedido.customer.numero),protegerTextoPlanilha_(pedido.customer.comp),protegerTextoPlanilha_(pedido.customer.bairro),
      agora,agora,1,pedido.total,pedido.notificationsOptIn===true
    ]);
  }
}

function obterDadosPainelAdmin_(sessao) {
  sessao=sessao||{role:'admin',name:'Administrador'};
  var ordersSheet=abaGestao_(GESTAO.SHEETS.ORDERS);
  var itemsSheet=abaGestao_(GESTAO.SHEETS.ITEMS);
  var noticesSheet=abaGestao_(GESTAO.SHEETS.NOTIFICATIONS);
  var historySheet=abaGestao_(GESTAO.SHEETS.HISTORY);
  var orderLast=ordersSheet.getLastRow();
  var allRows=orderLast>=2?ordersSheet.getRange(2,1,orderLast-1,GESTAO.ORDER_HEADERS.length).getValues():[];
  var itemRows=itemsSheet.getLastRow()>=2?itemsSheet.getRange(2,1,itemsSheet.getLastRow()-1,GESTAO.ITEM_HEADERS.length).getValues():[];
  var noticeRows=noticesSheet.getLastRow()>=2?noticesSheet.getRange(2,1,noticesSheet.getLastRow()-1,GESTAO.NOTIFICATION_HEADERS.length).getValues():[];
  var historyRows=historySheet.getLastRow()>=2?historySheet.getRange(2,1,historySheet.getLastRow()-1,GESTAO.HISTORY_HEADERS.length).getValues():[];
  var start=Math.max(0,allRows.length-200),selectedRows=allRows.slice(start).reverse();
  var selectedIds={},itemsByOrder={},noticeByOrder={},historyByOrder={},orders=[];
  selectedRows.forEach(function(r){selectedIds[String(r[0])]=true;});
  itemRows.forEach(function(r) {
    var id=String(r[0]||'');if(!selectedIds[id])return;
    if(!itemsByOrder[id])itemsByOrder[id]=[];
    itemsByOrder[id].push({kind:String(r[1]),reference:String(r[2]),name:String(r[3]),
      flavorSummary:String(r[4]),size:String(r[5]),quantity:Number(r[6]||0),
      unitPrice:Number(r[7]||0),total:Number(r[8]||0),obs:String(r[9]||'')});
  });
  noticeRows.forEach(function(r) {
    var id=String(r[1]||'');if(!selectedIds[id])return;
    noticeByOrder[id]={id:String(r[0]),createdAt:formatarDataPainel_(r[2]),status:String(r[6]),message:String(r[5])};
  });
  historyRows.forEach(function(r) {
    var id=String(r[1]||'');if(!selectedIds[id])return;
    if(!historyByOrder[id])historyByOrder[id]=[];
    historyByOrder[id].push({id:String(r[0]),createdAt:formatarDataPainel_(r[2]),oldStatus:String(r[3]||''),newStatus:String(r[4]||''),note:String(r[5]||''),responsible:String(r[6]||'')});
  });
  selectedRows.forEach(function(r) {
    var id=String(r[0]);
    orders.push({
      id:id,reviewId:String(r[1]),createdAt:formatarDataPainel_(r[2]),updatedAt:formatarDataPainel_(r[3]),
      status:String(r[4]),name:String(r[5]),phone:String(r[6]),notificationsOptIn:r[7]===true,
      cep:String(r[8]),street:String(r[9]),number:String(r[10]),complement:String(r[11]),
      neighborhood:String(r[12]),payment:String(r[13]),changeFor:String(r[14]),observations:String(r[15]),
      subtotal:Number(r[16]||0),shipping:Number(r[17]||0),total:Number(r[18]||0),
      deliveryDate:String(r[19]),city:String(r[20]),items:itemsByOrder[id]||[],
      lastNotification:noticeByOrder[id]||null,history:historyByOrder[id]||[]
    });
  });
  var statusCounts={};GESTAO.STATUSES.forEach(function(st){statusCounts[st]=0;});
  var hoje=Utilities.formatDate(new Date(),'America/Bahia','yyyy-MM-dd');
  var mesAtual=Utilities.formatDate(new Date(),'America/Bahia','yyyy-MM');
  var pedidosValidos=0,valorValido=0,hojeCount=0,mesCount=0,cancelados=0;
  var orderStatusById={};
  allRows.forEach(function(r) {
    var status=String(r[4]||''),id=String(r[0]||''),data=r[2];
    statusCounts[status]=(statusCounts[status]||0)+1;orderStatusById[id]=status;
    if(status==='Cancelado'){cancelados++;return;}
    pedidosValidos++;valorValido+=Number(r[18]||0);
    if(data instanceof Date) {
      var dia=Utilities.formatDate(data,'America/Bahia','yyyy-MM-dd');
      if(dia===hoje)hojeCount++;
      if(dia.slice(0,7)===mesAtual)mesCount++;
    }
  });
  var itensProducao={},observacoesProducao=[];
  itemRows.forEach(function(r) {
    var orderId=String(r[0]||''),status=orderStatusById[orderId];
    if(['Pedido confirmado','Em preparação','Pronto para entrega'].indexOf(status)<0)return;
    var kind=String(r[1]||''),name=String(r[3]||''),size=String(r[5]||''),qty=Number(r[6]||0);
    var summary=String(r[4]||''),obs=String(r[9]||'');
    function somar(nome,quantidade) {
      var key=nome+'|'+size;
      if(!itensProducao[key])itensProducao[key]={name:nome,size:size,quantity:0};
      itensProducao[key].quantity+=quantidade;
    }
    if(kind==='Combo') {
      var regex=/(\d+)x\s*([^,]+)/g,match,encontrou=false;
      while((match=regex.exec(summary))!==null){somar(String(match[2]).trim(),Number(match[1]));encontrou=true;}
      if(!encontrou)somar(name,qty);
    } else somar(name,qty);
    if(obs)observacoesProducao.push({orderId:orderId,note:obs});
  });
  allRows.forEach(function(r){
    var st=String(r[4]||''),obs=String(r[15]||'');
    if(obs&&['Pedido confirmado','Em preparação','Pronto para entrega'].indexOf(st)>=0)
      observacoesProducao.push({orderId:String(r[0]),note:'Observação do pedido: '+obs});
  });
  var producao=Object.keys(itensProducao).map(function(k){return itensProducao[k];})
    .sort(function(a,b){return a.name.localeCompare(b.name,'pt-BR');});
  var perms=['dashboard','orders','attendance','kanban','production','reports','catalog','history','print','bulk','manualOrder','schedule','notifications','team'];
  var permissions={};perms.forEach(function(p){permissions[p]=permissaoAdmin_(sessao,p);});
  permissions.overview=permissions.dashboard===true;
  if(sessao.role==='cozinha') {
    orders=orders.filter(function(o){return ['Pedido confirmado','Em preparação','Pronto para entrega'].indexOf(o.status)>=0;})
      .map(function(o){return {id:o.id,createdAt:o.createdAt,status:o.status,items:o.items.map(function(item){return {kind:item.kind,name:item.name,flavorSummary:item.flavorSummary,size:item.size,quantity:item.quantity,obs:item.obs};}),observations:o.observations,history:o.history};});
  } else if(sessao.role==='entrega') {
    orders=orders.filter(function(o){return ['Pronto para entrega','Saiu para entrega'].indexOf(o.status)>=0;})
      .map(function(o){return {id:o.id,createdAt:o.createdAt,status:o.status,name:o.name,phone:o.phone,cep:o.cep,street:o.street,number:o.number,complement:o.complement,neighborhood:o.neighborhood,city:o.city,deliveryDate:o.deliveryDate,observations:o.observations,payment:o.payment,changeFor:o.changeFor,subtotal:o.subtotal,shipping:o.shipping,total:o.total,items:o.items,history:o.history};});
  } else if(sessao.role==='cardapio') orders=[];
  var canCatalog=permissaoAdmin_(sessao,'catalog');
  var canManual=permissaoAdmin_(sessao,'manualOrder');
  var catalog=canCatalog?obterCatalogoAdmin_():[];
  var products=[],freights=[],users=[],catalogHistory=[],schedules=[];
  if(canManual) {
    var productSheet=abaGestao_(GESTAO.SHEETS.PRODUCTS),pLast=productSheet.getLastRow();
    if(pLast>=2)products=productSheet.getRange(2,1,pLast-1,4).getValues().map(function(r){return {id:String(r[0]),name:String(r[1]),category:String(r[2]),available:r[3]===true};}).filter(function(p){return p.available;});
    var freightSheet=abaGestao_(GESTAO.SHEETS.SHIPPING),fLast=freightSheet.getLastRow();
    if(fLast>=2)freights=freightSheet.getRange(2,1,fLast-1,3).getValues().filter(function(r){return r[2]!==false;}).map(function(r){return {neighborhood:String(r[0]),fee:Number(r[1]||0)};});
  }
  if(canCatalog) {
    var hist=abaGestao_(GESTAO.SHEETS.CATALOG_HISTORY),hLast=hist.getLastRow();
    if(hLast>=2)catalogHistory=hist.getRange(Math.max(2,hLast-49),1,Math.min(50,hLast-1),GESTAO.CATALOG_HISTORY_HEADERS.length).getValues().reverse().map(function(r){return {id:String(r[0]),catalogId:String(r[1]),createdAt:formatarDataPainel_(r[2]),oldPrice:Number(r[3]||0),newPrice:Number(r[4]||0),oldActive:r[5]===true,newActive:r[6]===true,responsible:String(r[7]||'')};});
    var agenda=abaGestao_(GESTAO.SHEETS.CATALOG_SCHEDULE),aLast=agenda.getLastRow();
    if(aLast>=2)schedules=agenda.getRange(2,1,aLast-1,GESTAO.CATALOG_SCHEDULE_HEADERS.length).getValues().filter(function(r){return !r[4];}).map(function(r){return {id:String(r[0]),catalogId:String(r[1]),active:r[2]===true,effectiveAt:formatarDataPainel_(r[3])};});
  }
  if(sessao.role==='admin') {
    var userSheet=abaGestao_(GESTAO.SHEETS.USERS),uLast=userSheet.getLastRow();
    if(uLast>=2)users=userSheet.getRange(2,1,uLast-1,GESTAO.USER_HEADERS.length).getValues().map(function(r){return {id:String(r[0]),name:String(r[1]),username:String(r[2]),role:String(r[4]),active:r[5]===true,lastLogin:formatarDataPainel_(r[7])};});
  }
  return {
    ok:true,role:sessao.role,user:{name:sessao.name,username:sessao.username},permissions:permissions,
    orders:orders,statuses:GESTAO.STATUSES,
    stats:{total:allRows.length,awaiting:statusCounts[STATUS_INICIAL_PEDIDO_]||0,
      inProgress:(statusCounts['Pedido confirmado']||0)+(statusCounts['Em preparação']||0),
      outForDelivery:statusCounts['Saiu para entrega']||0,delivered:statusCounts['Entregue']||0,
      cancelled:cancelados,validOrders:pedidosValidos,ordersValue:permissaoAdmin_(sessao,'reports')?arredondarDinheiro_(valorValido):null,
      averageTicket:permissaoAdmin_(sessao,'reports')?(pedidosValidos?arredondarDinheiro_(valorValido/pedidosValidos):0):null,today:hojeCount,thisMonth:mesCount},
    catalog:catalog,products:products,freights:freights,users:users,
    catalogHistory:catalogHistory,schedules:schedules,
    production:{items:permissaoAdmin_(sessao,'production')?producao:[],notes:permissaoAdmin_(sessao,'production')?observacoesProducao:[]},
    spreadsheetUrl:planilhaGestao_().getUrl()
  };
}
function obterRelatorioAdmin_(params,sessao) {
  var aba=abaGestao_(GESTAO.SHEETS.ORDERS),ultima=aba.getLastRow();
  var rows=ultima>=2?aba.getRange(2,1,ultima-1,GESTAO.ORDER_HEADERS.length).getValues():[];
  var from=String(params.from||''),to=String(params.to||'');
  var status={},payments={},neighborhoods={},selected={},total=0,count=0,cancelled=0;
  function dia(valor) {
    if(valor instanceof Date)return Utilities.formatDate(valor,'America/Bahia','yyyy-MM-dd');
    var d=new Date(valor);return isNaN(d.getTime())?'':Utilities.formatDate(d,'America/Bahia','yyyy-MM-dd');
  }
  rows.forEach(function(r) {
    var date=dia(r[2]);if(from&&date<from)return;if(to&&date>to)return;
    var st=String(r[4]||''),id=String(r[0]||'');
    status[st]=(status[st]||0)+1;selected[id]=true;
    if(st==='Cancelado'){cancelled++;return;}
    count++;total+=Number(r[18]||0);
    var pay=String(r[13]||'Não informado');payments[pay]=(payments[pay]||0)+Number(r[18]||0);
    var hood=String(r[12]||'Não informado');neighborhoods[hood]=(neighborhoods[hood]||0)+1;
  });
  var itemsSheet=abaGestao_(GESTAO.SHEETS.ITEMS),iLast=itemsSheet.getLastRow();
  var itemRows=iLast>=2?itemsSheet.getRange(2,1,iLast-1,GESTAO.ITEM_HEADERS.length).getValues():[];
  var products={};
  itemRows.forEach(function(r) {
    if(!selected[String(r[0]||'')]||!r[0])return;
    function add(name,size,qty,value) {
      var key=name+'|'+size;if(!products[key])products[key]={name:name,size:size,quantity:0,total:0};
      products[key].quantity+=qty;products[key].total+=value;
    }
    if(String(r[1])==='Combo') {
      var re=/(\d+)x\s*([^,]+)/g,m,found=false,unit=Number(r[7]||0);
      while((m=re.exec(String(r[4]||'')))!==null){add(String(m[2]).trim(),String(r[5]||''),Number(m[1]),unit*Number(m[1]));found=true;}
      if(!found)add(String(r[3]||''),String(r[5]||''),Number(r[6]||0),Number(r[8]||0));
    } else add(String(r[3]||''),String(r[5]||''),Number(r[6]||0),Number(r[8]||0));
  });
  function ordenado(obj,key){return Object.keys(obj).map(function(k){var x={name:k,value:obj[k]};x[key]=obj[k];return x;});}
  return {ok:true,from:from,to:to,orders:count+cancelled,validOrders:count,cancelled:cancelled,
    orderValue:arredondarDinheiro_(total),averageTicket:count?arredondarDinheiro_(total/count):0,
    statuses:status,payments:payments,neighborhoods:neighborhoods,
    products:Object.keys(products).map(function(k){return products[k];}).sort(function(a,b){return b.quantity-a.quantity;})};
}
function aplicarProgramacoesCatalogoPendentes_(abaCatalogo) {
  var ss=planilhaGestao_(),agenda=ss.getSheetByName(GESTAO.SHEETS.CATALOG_SCHEDULE);
  if(!agenda||agenda.getLastRow()<2)return;
  var ultima=agenda.getLastRow(),rows=agenda.getRange(2,1,ultima-1,GESTAO.CATALOG_SCHEDULE_HEADERS.length).getValues();
  var agora=new Date(),catalogRows=abaCatalogo.getLastRow()>=2?abaCatalogo.getRange(2,1,abaCatalogo.getLastRow()-1,GESTAO.CATALOG_HEADERS.length).getValues():[];
  var pendentes=[];
  rows.forEach(function(r,i) {
    if(r[4])return;
    var data=r[3] instanceof Date?r[3]:new Date(r[3]);
    if(!isNaN(data.getTime())&&data.getTime()<=agora.getTime())pendentes.push({row:r,index:i,date:data});
  });
  pendentes.sort(function(a,b){return a.date.getTime()-b.date.getTime();});
  pendentes.forEach(function(item) {
    var r=item.row,id=String(r[1]||''),active=r[2]===true,linha=-1;
    for(var j=0;j<catalogRows.length;j++)if(String(catalogRows[j][0])===id){linha=j+2;break;}
    if(linha>=2) {
      var anterior=abaCatalogo.getRange(linha,7,1,3).getValues()[0];
      if(anterior[1]!==active) {
        abaCatalogo.getRange(linha,8,1,2).setValues([[active,agora]]);
        abaGestao_(GESTAO.SHEETS.CATALOG_HISTORY).appendRow([criarIdUnico_('CAT-'),id,agora,Number(anterior[0]||0),Number(anterior[0]||0),anterior[1]===true,active,String(r[6]||'Programação automática')]);
      }
    }
    agenda.getRange(item.index+2,5).setValue(agora);
  });
}
function criarUsuarioEquipeAdmin_(payload,sessao) {
  if(!sessao||sessao.role!=='admin')throw new Error('Somente o administrador principal pode criar usuários.');
  var nome=limparCampo_(payload.name,80),username=limparCampo_(payload.username,40).toLowerCase(),perfil=String(payload.role||'');
  var papeis=['gerente','atendimento','cozinha','entrega','cardapio'];
  if(!nome)throw new Error('Informe o nome do usuário.');
  if(!/^[a-z0-9._-]{3,40}$/.test(username))throw new Error('O usuário deve ter de 3 a 40 caracteres: letras, números, ponto, hífen ou sublinhado.');
  if(username==='admin')throw new Error('O usuário "admin" é reservado para o administrador principal. Escolha outro identificador.');
  if(papeis.indexOf(perfil)<0)throw new Error('Selecione um perfil de acesso válido.');
  if(buscarUsuarioEquipe_(username))throw new Error('Já existe um usuário com este identificador.');
  var chave=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
  var id=criarIdUnico_('USR-'),agora=new Date();
  abaGestao_(GESTAO.SHEETS.USERS).appendRow([id,nome,username,hashChaveEquipe_(chave),perfil,true,agora,'']);
  return {ok:true,user:{id:id,name:nome,username:username,role:perfil,active:true},accessKey:chave,message:'Usuário criado. Copie a chave de acesso agora; ela não será exibida novamente.'};
}
function alternarUsuarioEquipeAdmin_(payload,sessao) {
  if(!sessao||sessao.role!=='admin')throw new Error('Somente o administrador principal pode alterar acessos.');
  var id=String(payload.id||''),active=payload.active===true;
  if(!id)throw new Error('Usuário não identificado.');
  var aba=abaGestao_(GESTAO.SHEETS.USERS),ultima=aba.getLastRow();
  if(ultima<2)throw new Error('Não há usuários cadastrados.');
  var rows=aba.getRange(2,1,ultima-1,GESTAO.USER_HEADERS.length).getValues();
  for(var i=0;i<rows.length;i++)if(String(rows[i][0])===id) {
    aba.getRange(i+2,6).setValue(active);
    invalidarSessoesEquipe_(id);
    return {ok:true,message:active?'Acesso reativado. As sessões anteriores foram encerradas.':'Acesso desativado. As sessões existentes foram encerradas.'};
  }
  throw new Error('Usuário não encontrado.');
}
function redefinirChaveEquipeAdmin_(payload,sessao) {
  if(!sessao||sessao.role!=='admin')throw new Error('Somente o administrador principal pode redefinir chaves da equipe.');
  var id=limparCampo_(payload&&payload.id,60);
  if(!id)throw new Error('Usuário não identificado.');
  var aba=abaGestao_(GESTAO.SHEETS.USERS),ultima=aba.getLastRow();
  if(ultima<2)throw new Error('Não há usuários cadastrados.');
  var rows=aba.getRange(2,1,ultima-1,GESTAO.USER_HEADERS.length).getValues();
  for(var i=0;i<rows.length;i++)if(String(rows[i][0])===id) {
    var accessKey=Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'');
    aba.getRange(i+2,4).setValue(hashChaveEquipe_(accessKey));
    invalidarSessoesEquipe_(id);
    return {ok:true,user:{id:id,name:String(rows[i][1]||''),username:String(rows[i][2]||''),active:rows[i][5]===true},accessKey:accessKey,
      message:rows[i][5]===true?'Nova chave gerada. A chave anterior foi invalidada; copie e entregue a nova chave.':'Nova chave gerada. O acesso continua desativado até ser reativado.'};
  }
  throw new Error('Usuário não encontrado.');
}
function alterarChavePropriaEquipe_(payload,sessao) {
  if(!sessao||sessao.role==='admin'||!sessao.userId||sessao.userId==='master')throw new Error('Esta função está disponível somente para usuários da equipe.');
  var usuario=buscarUsuarioEquipe_(String(sessao.username||''));
  if(!usuario||usuario.ativo!==true||usuario.id!==sessao.userId)throw new Error('Este acesso não está mais ativo. Entre novamente com o administrador.');
  var chaveAtual=String(payload&&payload.currentKey||''),novaChave=validarSenhaAdmin_(payload&&payload.newKey);
  if(!compararSeguro_(hashChaveEquipe_(chaveAtual),usuario.hash))throw new Error('A chave atual está incorreta. Confira a chave usada para entrar no painel.');
  if(compararSeguro_(hashChaveEquipe_(novaChave),usuario.hash))throw new Error('A nova chave precisa ser diferente da chave atual.');
  abaGestao_(GESTAO.SHEETS.USERS).getRange(usuario.row,4).setValue(hashChaveEquipe_(novaChave));
  invalidarSessoesEquipe_(usuario.id);
  return {ok:true,staffKeyChanged:true,message:'Sua chave foi alterada. Entre novamente com seu usuário e a nova chave.'};
}
function programarCatalogoAdmin_(payload,sessao) {
  var id=String(payload.id||''),active=payload.active===true;
  if(!CATALOGO_ITENS_FIXOS_.some(function(x){return x.id===id;}))throw new Error('Produto não encontrado no catálogo permitido.');
  var data=new Date(String(payload.effectiveAt||''));
  if(isNaN(data.getTime())||data.getTime()<Date.now()+60000||data.getTime()>Date.now()+90*86400000)throw new Error('Escolha uma data entre 1 minuto e 90 dias a partir de agora.');
  abaGestao_(GESTAO.SHEETS.CATALOG_SCHEDULE).appendRow([criarIdUnico_('SCH-'),id,active,data,'',new Date(),limparCampo_(sessao&&sessao.name,80)||'Painel administrativo']);
  return {ok:true,message:'Alteração programada. Ela será aplicada na primeira consulta ao catálogo após o horário escolhido.'};
}
function atualizarStatusEmLoteAdmin_(payload,sessao) {
  var ids=Array.isArray(payload.orderIds)?payload.orderIds:[];
  var status=String(payload.status||'');
  if(!ids.length||ids.length>50)throw new Error('Selecione de 1 a 50 pedidos por operação.');
  if(GESTAO.STATUSES.indexOf(status)<0)throw new Error('Status inválido.');
  var atualizados=0,inalterados=0,erros=[];
  ids.forEach(function(id) {
    try {
      var result=atualizarStatusPedidoAdmin_({orderId:String(id),status:status,note:'Atualização em lote pelo painel.'},sessao);
      if(result.unchanged)inalterados++;else atualizados++;
    } catch(e) {erros.push(String(id)+': '+limparCampo_(e&&e.message,100));}
  });
  return {ok:true,updated:atualizados,unchanged:inalterados,failed:erros.length,errors:erros.slice(0,10),
    message:atualizados+' pedido(s) atualizado(s), '+inalterados+' sem alteração e '+erros.length+' com erro.'};
}
function criarPedidoManualAdmin_(payload,sessao) {
  var origem=payload&&typeof payload==='object'?payload:{};
  var cliente=origem.customer&&typeof origem.customer==='object'?origem.customer:{};
  var orderId='TI-'+Utilities.formatDate(new Date(),'America/Bahia','yyMMdd')+'-'+Utilities.getUuid().replace(/-/g,'').slice(0,10).toUpperCase();
  var reviewId=(Utilities.getUuid().replace(/-/g,'')+Utilities.getUuid().replace(/-/g,'')).slice(0,24).toUpperCase();
  var bairro=limparCampo_(cliente.bairro,100),frete=taxaEntregaBairro_(bairro);
  if(frete===null||!isFinite(frete))throw new Error('O bairro não possui taxa de entrega ativa cadastrada.');
  var combos=Array.isArray(origem.combos)?origem.combos:[];
  if(!combos.length)throw new Error('Adicione pelo menos um combo.');
  var subtotal=0;
  combos.forEach(function(item) {
    var catalog=obterItemCatalogo_(String(item.comboId||''));
    if(!catalog||catalog.tipo!=='COMBO'||catalog.ativo!==true)throw new Error('Um dos combos está indisponível.');
    subtotal+=catalog.preco;
  });
  var dados={
    orderId:orderId,reviewOrderId:reviewId,customer:cliente,
    notificationsOptIn:origem.notificationsOptIn===true,payment:String(origem.payment||''),
    changeFor:limparCampo_(origem.changeFor,40),observations:limparCampo_(origem.observations,500),
    subtotal:arredondarDinheiro_(subtotal),shippingFee:frete,total:arredondarDinheiro_(subtotal+frete),
    firstOrderFreeShipping:false,combos:combos,avulsas:[]
  };
  var pedido=validarPedidoPublico_(dados);
  if(pedidoExistePorCodigoAvaliacao_(pedido.reviewId)||pedidoExistePorId_(pedido.orderId))throw new Error('Não foi possível gerar um código único para o pedido. Tente novamente.');
  var agora=new Date(),status=STATUS_INICIAL_PEDIDO_;
  abaGestao_(GESTAO.SHEETS.ORDERS).appendRow([
    pedido.orderId,pedido.reviewId,agora,agora,status,protegerTextoPlanilha_(pedido.customer.name),
    pedido.customer.phone,pedido.notificationsOptIn,pedido.customer.cep,protegerTextoPlanilha_(pedido.customer.rua),
    protegerTextoPlanilha_(pedido.customer.numero),protegerTextoPlanilha_(pedido.customer.comp),
    protegerTextoPlanilha_(pedido.customer.bairro),pedido.payment,protegerTextoPlanilha_(pedido.troco),
    protegerTextoPlanilha_(pedido.observations),pedido.subtotal,pedido.shipping,pedido.total,pedido.deliveryDate,pedido.customer.cidade
  ]);
  var itemRows=pedido.items.map(function(item){return [pedido.orderId,item.kind,item.reference,item.name,item.flavorSummary,item.size,item.quantity,item.unitPrice,item.total,protegerTextoPlanilha_(item.obs)];});
  if(itemRows.length) {
    var sheet=abaGestao_(GESTAO.SHEETS.ITEMS);
    sheet.getRange(sheet.getLastRow()+1,1,itemRows.length,GESTAO.ITEM_HEADERS.length).setValues(itemRows);
  }
  registrarOuAtualizarCliente_(pedido,agora);
  abaGestao_(GESTAO.SHEETS.HISTORY).appendRow([criarIdUnico_('HIS-'),pedido.orderId,agora,'',status,'Pedido cadastrado manualmente pelo painel',limparCampo_(sessao&&sessao.name,80)||'Painel administrativo']);
  return {ok:true,orderId:pedido.orderId,message:'Pedido manual registrado e incluído na fila de confirmação.'};
}


function aplicarProgramacoesCatalogoAutomaticas_() {
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(10000))return 'Outra operação administrativa está em andamento.';
  try {
    var aba=garantirCatalogo_();
    aplicarProgramacoesCatalogoPendentes_(aba);
    return 'Programações de disponibilidade verificadas.';
  } finally {
    if(lock.hasLock())lock.releaseLock();
  }
}
function configurarGatilhoProgramacaoCatalogo() {
  var handler='aplicarProgramacoesCatalogoAutomaticas_';
  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if(trigger.getHandlerFunction()===handler)ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger(handler).timeBased().everyMinutes(5).create();
  return 'Gatilho configurado. O Apps Script verificará as programações a cada 5 minutos.';
}

function formatarDataPainel_(valor) {
  if(valor instanceof Date) return Utilities.formatDate(valor,'America/Bahia','dd/MM/yyyy HH:mm');
  return String(valor||'');
}

function criarMensagemStatus_(pedido,status) {
  var primeiro=String(pedido.name||'').trim().split(/\s+/)[0] || 'cliente';
  var saudacao='Olá, '+primeiro+'! 😊\n\nTemos uma atualização sobre seu pedido '+pedido.id+' no Tempero da Ilma.\n\n';
  var textos={
    'Pedido confirmado':'Seu pedido foi confirmado! Em breve começaremos a preparar suas marmitas.',
    'Em preparação':'Seu pedido está em preparação. Nossa equipe já está organizando tudo com carinho.',
    'Pronto para entrega':'Seu pedido está pronto para entrega. Avisaremos quando sair para o seu endereço.',
    'Saiu para entrega':'Seu pedido saiu para entrega! Fique atento ao telefone para acompanhar o recebimento.',
    'Entregue':'Seu pedido consta como entregue. Esperamos que aproveite suas marmitas! ❤️',
    'Cancelado':'Seu pedido foi cancelado. Caso tenha dúvidas, fale conosco por esta conversa.'
  };
  return saudacao+(textos[status] || ('O status do seu pedido foi atualizado para: '+status+'.'))+
    '\n\nObrigado por escolher o Tempero da Ilma! ❤️';
}

function executarOperacaoAdmin_(params,tipo) {
  var operationId=String(params.operationId||''),cache=CacheService.getScriptCache(),cacheKey='temp-admin-op:'+operationId;
  try {
    if(!/^[A-Fa-f0-9-]{20,50}$/.test(operationId))throw new Error('Identificação da operação inválida.');
    var sessao=obterSessaoAdmin_(params.token);
    if(!sessao)throw new Error('Sessão inválida ou expirada.');
    var capacidade=tipo==='status'?(sessao.role==='cozinha'?'kitchenStatus':sessao.role==='entrega'?'deliveryStatus':'orders'):
      ({notification:'notifications',password:'team',staffKey:'staffSelfKey',catalog:'catalog',createStaff:'team',toggleStaff:'team',resetStaffKey:'team',bulkStatus:'bulk',manualOrder:'manualOrder',scheduleCatalog:'schedule'}[tipo]||'adminOnly');
    if(!permissaoAdmin_(sessao,capacidade))throw new Error('Seu perfil não tem permissão para esta operação.');
    var payload=JSON.parse(String(params.payload||'{}')),lock=LockService.getScriptLock();
    lock.waitLock(10000);
    var resultado;
    try {
      if(tipo==='status')resultado=atualizarStatusPedidoAdmin_(payload,sessao);
      else if(tipo==='notification')resultado=marcarNotificacaoAdmin_(payload);
      else if(tipo==='password')resultado=alterarSenhaAdmin_(payload);
      else if(tipo==='staffKey')resultado=alterarChavePropriaEquipe_(payload,sessao);
      else if(tipo==='catalog')resultado=atualizarCatalogoAdmin_(payload,sessao);
      else if(tipo==='createStaff')resultado=criarUsuarioEquipeAdmin_(payload,sessao);
      else if(tipo==='toggleStaff')resultado=alternarUsuarioEquipeAdmin_(payload,sessao);
      else if(tipo==='resetStaffKey')resultado=redefinirChaveEquipeAdmin_(payload,sessao);
      else if(tipo==='bulkStatus')resultado=atualizarStatusEmLoteAdmin_(payload,sessao);
      else if(tipo==='manualOrder')resultado=criarPedidoManualAdmin_(payload,sessao);
      else if(tipo==='scheduleCatalog')resultado=programarCatalogoAdmin_(payload,sessao);
      else throw new Error('Operação administrativa desconhecida.');
    } finally {if(lock.hasLock())lock.releaseLock();}
    cache.put(cacheKey,JSON.stringify(resultado),300);
    return respostaTexto_(resultado);
  } catch(erro) {
    var falha={ok:false,message:limparCampo_(erro&&erro.message,180)||'Não foi possível concluir a operação.'};
    try{cache.put(cacheKey,JSON.stringify(falha),300);}catch(ignorar){}
    return respostaTexto_(falha);
  }
}

function alterarSenhaAdmin_(payload) {
  var senha=validarSenhaAdmin_(payload && payload.newPassword);
  // Trocar a senha também invalida sessões em outros navegadores e dispositivos.
  definirSenhaPainelTempero(senha);
  return {ok:true,passwordChanged:true,message:'Senha alterada com sucesso. Faça login novamente com sua nova senha.'};
}

function atualizarStatusPedidoAdmin_(payload,sessao) {
  var orderId=limparCampo_(payload.orderId,60);
  var novoStatus=String(payload.status||'');
  if(GESTAO.STATUSES.indexOf(novoStatus)<0) throw new Error('Status inválido.');
  if(sessao&&sessao.role==='cozinha'&&['Em preparação','Pronto para entrega'].indexOf(novoStatus)<0)throw new Error('O perfil Cozinha só pode avançar pedidos para preparação ou prontos.');
  if(sessao&&sessao.role==='entrega'&&['Saiu para entrega','Entregue'].indexOf(novoStatus)<0)throw new Error('O perfil Entregas só pode atualizar a saída e a conclusão da entrega.');
  var local=linhaPedidoPorId_(orderId);
  if(!local) throw new Error('Pedido não encontrado.');
  var linha=local.row,aba=local.sheet;
  var dados=aba.getRange(linha,1,1,GESTAO.ORDER_HEADERS.length).getValues()[0];
  var antigo=String(dados[4]||'');
  if(antigo===novoStatus) return {ok:true,unchanged:true,message:'O pedido já está com esse status.'};
  var agora=new Date();
  aba.getRange(linha,4).setValue(agora);
  aba.getRange(linha,5).setValue(novoStatus);
  var nota=limparCampo_(payload.note,300);
  abaGestao_(GESTAO.SHEETS.HISTORY).appendRow([
    criarIdUnico_('HIS-'),orderId,agora,antigo,novoStatus,protegerTextoPlanilha_(nota),limparCampo_(sessao&&sessao.name,80)||'Painel administrativo'
  ]);

  var pedido={id:orderId,name:String(dados[5]||'')};
  var message=criarMensagemStatus_(pedido,novoStatus);
  var notificationId=criarIdUnico_('NOT-');
  abaGestao_(GESTAO.SHEETS.NOTIFICATIONS).appendRow([
    notificationId,orderId,agora,String(dados[6]||''),novoStatus,
    protegerTextoPlanilha_(message),'PRONTA_PARA_ABRIR_NO_WHATSAPP',agora
  ]);
  return {ok:true,orderId:orderId,status:novoStatus,notificationId:notificationId,message:'Status atualizado e mensagem preparada.'};
}

function marcarNotificacaoAdmin_(payload) {
  var id=String(payload.notificationId||'');
  if(!id) throw new Error('Notificação não identificada.');
  var aba=abaGestao_(GESTAO.SHEETS.NOTIFICATIONS),ultima=aba.getLastRow();
  if(ultima<2) throw new Error('Notificação não encontrada.');
  var ids=aba.getRange(2,1,ultima-1,1).getValues();
  for(var i=ids.length-1;i>=0;i--) {
    if(String(ids[i][0])===id) {
      aba.getRange(i+2,7).setValue('LINK_ABERTO_NO_WHATSAPP');
      aba.getRange(i+2,8).setValue(new Date());
      return {ok:true,message:'Link do WhatsApp aberto. O envio ainda depende de confirmação manual.'};
    }
  }
  throw new Error('Notificação não encontrada.');
}



function pedidoExistePorId_(orderId) {
  var aba=abaGestao_(GESTAO.SHEETS.ORDERS),ultima=aba.getLastRow();
  if(ultima<2) return false;
  return aba.getRange(2,1,ultima-1,1).getValues().some(function(linha){return String(linha[0])===String(orderId);});
}

function validarLimiteRegistroPedido_(telefone) {
  var cache=CacheService.getScriptCache();
  var bytes=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(telefone),Utilities.Charset.UTF_8);
  var chave='temp-order-rate:'+bytes.map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('').slice(0,24);
  var atual=Number(cache.get(chave)||0);
  if(atual>=8) throw new Error('Muitos pedidos foram registrados deste telefone em pouco tempo. Aguarde alguns minutos e tente novamente.');
  cache.put(chave,String(atual+1),900);
}

function dataEntregaSabadoServidor_() {
  var agora=new Date(),fuso='America/Bahia';
  var dia=Number(Utilities.formatDate(agora,fuso,'u'))%7;
  var dias=(6-dia+7)%7;
  if(dias===0) dias=7;
  return Utilities.formatDate(new Date(agora.getTime()+dias*86400000),fuso,'dd/MM');
}
