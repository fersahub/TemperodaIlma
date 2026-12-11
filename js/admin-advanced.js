(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => Number(value||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const dateText = value => String(value||'').trim();
  let data = null, lastReport = null, selectedOrders = new Set(), reportInicializado=false;

  function toast(message) {
    const el=$('admin-toast'); if(!el)return;
    el.textContent=message;el.classList.add('show');
    window.setTimeout(()=>el.classList.remove('show'),3600);
  }
  function token() { return sessionStorage.getItem('tempero_admin_token')||''; }
  function jsonp(action,params) {
    return new Promise((resolve,reject)=>{
      const api=window.TEMPERO_CONFIG&&window.TEMPERO_CONFIG.avaliacoes&&window.TEMPERO_CONFIG.avaliacoes.apiUrl;
      if(!api)return reject(new Error('Endpoint do painel não configurado.'));
      const callback='adminExtra_'+Date.now()+'_'+Math.floor(Math.random()*100000);
      const script=document.createElement('script');
      const query=new URLSearchParams(Object.assign({action,callback},params||{}));
      let ended=false,called=false;
      const finish=(err,value)=>{
        if(ended)return;ended=true;
        try{delete window[callback];}catch(e){window[callback]=undefined;}
        script.remove();clearTimeout(timer);
        if(err)reject(err);else resolve(value);
      };
      window[callback]=value=>{called=true;finish(null,value);};
      script.onerror=()=>finish(new Error('Não foi possível consultar o Apps Script.'));
      script.onload=()=>{if(!called)finish(new Error('O servidor não respondeu a esta consulta.'));};
      const timer=window.setTimeout(()=>finish(new Error('A consulta excedeu o tempo limite.')),15000);
      script.src=api+(api.indexOf('?')>=0?'&':'?')+query.toString();
      script.async=true;document.head.appendChild(script);
    });
  }
  function orderLink(order) {
    const button=document.createElement('button');
    button.className='button button-ghost';button.type='button';button.textContent='Ver pedido';
    button.addEventListener('click',()=>window.AdminPainel&&window.AdminPainel.abrirPedido(order.id));
    return button;
  }
  function applyPermissions() {
    if(!data)return;
    const p=data.permissions&&typeof data.permissions==='object'?data.permissions:{};
    const user=data.user&&typeof data.user==='object'?data.user:{};
    const rawRole=String(data.role||user.role||'').trim().toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[\s_-]+/g,'');
    // No Apps Script, a sessão principal é sempre identificada pelo usuário "admin".
    const isPrimaryAdmin=String(user.username||'').trim().toLowerCase()==='admin'
      ||['admin','administrador','administradorprincipal','master','owner'].includes(rawRole);
    const role=isPrimaryAdmin?'admin':rawRole;
    const roleDefaults={
      admin:['dashboard','orders','attendance','kanban','production','reports','catalog','history','print','bulk','manualOrder','schedule','notifications','team'],
      gerente:['dashboard','orders','attendance','kanban','production','reports','catalog','history','print','bulk','manualOrder','schedule','notifications'],
      atendimento:['dashboard','orders','attendance','kanban','history','manualOrder','notifications'],
      cozinha:['dashboard','kanban','production','history','kitchenStatus'],
      entrega:['dashboard','orders','kanban','history','deliveryStatus'],
      cardapio:['dashboard','catalog','schedule']
    };
    function canAccess(capability) {
      const key=capability==='overview'?'dashboard':capability;
      if(isPrimaryAdmin)return roleDefaults.admin.includes(key);
      if(Object.prototype.hasOwnProperty.call(p,capability))return p[capability]===true;
      if(Object.prototype.hasOwnProperty.call(p,key))return p[key]===true;
      if(Object.prototype.hasOwnProperty.call(roleDefaults,role))return roleDefaults[role].includes(key);
      // Perfil desconhecido: a interface não deve sumir; cada operação continua protegida no servidor.
      return true;
    }
    document.querySelectorAll('[data-admin-tab]').forEach(tab=>{
      tab.hidden=!canAccess(tab.dataset.adminTab);
    });
    document.querySelectorAll('[data-admin-panel]').forEach(panel=>{
      panel.hidden=!canAccess(panel.dataset.adminPanel);
    });
    const visibleTabs=Array.from(document.querySelectorAll('[data-admin-tab]')).filter(tab=>!tab.hidden);
    const active=document.querySelector('[data-admin-tab][aria-selected="true"]');
    if(!active||active.hidden) {
      if(visibleTabs.length&&window.AdminPainel)window.AdminPainel.ativarAba(visibleTabs[0].dataset.adminTab);
    }
    let warning=$('admin-access-warning');
    if(!visibleTabs.length) {
      // Última proteção visual: nunca deixar o administrador diante de uma tela vazia.
      document.querySelectorAll('[data-admin-tab]').forEach(tab=>{tab.hidden=false;});
      if(window.AdminPainel)window.AdminPainel.ativarAba('overview');
      const nav=$('admin-tabs');
      if(!warning&&nav) {
        warning=document.createElement('section');
        warning.id='admin-access-warning';
        warning.className='admin-access-warning';
        warning.setAttribute('role','status');
        nav.parentNode.insertBefore(warning,nav);
      }
      if(warning)warning.innerHTML='<strong>As áreas foram abertas em modo de contingência.</strong><p>O painel recebeu permissões incompletas. As operações continuam sendo validadas pelo servidor.</p>';
    } else if(warning)warning.remove();
    const bulk=$('bulk-apply');
    if(bulk&&bulk.closest('.bulk-toolbar'))bulk.closest('.bulk-toolbar').hidden=!canAccess('bulk');
    const manual=$('manual-order-open');
    if(manual)manual.hidden=!canAccess('manualOrder');
    const staff=$('team-create-form');
    if(staff)staff.hidden=!canAccess('team');
    const changePassword=$('admin-change-password');
    if(changePassword)changePassword.hidden=!isPrimaryAdmin;
    const changeStaffKey=$('staff-change-key');
    if(changeStaffKey)changeStaffKey.hidden=isPrimaryAdmin;
    const scheduleForm=$('catalog-schedule-form');
    if(scheduleForm)scheduleForm.hidden=!canAccess('schedule');
    const financeVisible=canAccess('reports');
    ['stat-order-value-card','stat-ticket-card'].forEach(id=>{const el=$(id);if(el)el.hidden=!financeVisible;});
  }
  function renderWorkspaceHeader() {
    const now=new Date(),hour=now.getHours();
    const greeting=hour<12?'Bom dia!':hour<18?'Boa tarde!':'Boa noite!';
    const title=$('dashboard-greeting'),date=$('dashboard-date'),updated=$('overview-updated');
    if(title)title.textContent=greeting;
    if(date)date.textContent=now.toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long',year:'numeric'});
    if(updated){const last=$('last-updated');updated.textContent=last&&last.textContent!=='—'?last.textContent:now.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});}
  }
  function renderOverview() {
    if(!data)return;
    renderWorkspaceHeader();
    const st=data.stats||{};
    $('stat-today').textContent=st.today||0;
    $('stat-month').textContent=st.thisMonth||0;
    $('stat-order-value').textContent=money(st.ordersValue);
    $('stat-ticket').textContent=money(st.averageTicket);
    const alerts=[];
    if(Number(st.awaiting||0)>0)alerts.push({level:'warning',title:st.awaiting+' pedido(s) aguardando confirmação',detail:'Confira os pedidos antes de aceitar a produção.'});
    const activeCombos=(data.catalog||[]).filter(x=>x.tipo==='COMBO'&&x.ativo);
    if((data.permissions||{}).catalog&&activeCombos.length===0)alerts.push({level:'danger',title:'Nenhum combo está ativo',detail:'Os clientes não conseguem montar pedidos pelo cardápio.'});
    const inactive=(data.catalog||[]).filter(x=>x.tipo==='AVULSA'&&!x.ativo);
    if(inactive.length)alerts.push({level:'info',title:inactive.length+' opção(ões) avulsa(s) inativa(s)',detail:'Confira se a indisponibilidade foi intencional.'});
    if(!alerts.length)alerts.push({level:'ok',title:'Nenhum alerta identificado',detail:'A operação não apresenta pendências destacadas neste momento.'});
    $('dashboard-alerts').innerHTML=alerts.map(a=>'<article class="alert-item" data-level="'+a.level+'"><strong>'+esc(a.title)+'</strong><p>'+esc(a.detail)+'</p></article>').join('');
  }
  function renderAttendance() {
    if(!data||!$('attendance-list'))return;
    const pending=(data.orders||[]).filter(o=>o.status==='Aguardando confirmação');
    const notifications=(data.orders||[]).filter(o=>o.lastNotification&&o.lastNotification.status==='PRONTA_PARA_ABRIR_NO_WHATSAPP');
    let html='';
    if(pending.length)html+='<h3 class="subheading">Aguardando conferência ('+pending.length+')</h3>'+pending.map(o=>'<article class="queue-row"><div><strong>'+esc(o.name||o.id)+'</strong><small>'+esc(o.id)+' · '+esc(o.neighborhood||'')+' · '+money(o.total)+'</small></div><span class="status-pill" data-status="'+esc(o.status)+'">'+esc(o.status)+'</span><button class="button button-primary" type="button" data-open-order="'+esc(o.id)+'">Conferir</button></article>').join('');
    if(notifications.length)html+='<h3 class="subheading">Mensagens preparadas ('+notifications.length+')</h3>'+notifications.map(o=>'<article class="queue-row"><div><strong>'+esc(o.name||o.id)+'</strong><small>'+esc(o.id)+' · '+esc(o.lastNotification.createdAt||'')+'</small></div><span class="status-pill">Mensagem pronta</span><button class="button button-ghost" type="button" data-open-order="'+esc(o.id)+'">Abrir pedido</button></article>').join('');
    if(!html)html='<div class="empty-state">Nenhuma pendência de atendimento encontrada nos pedidos exibidos.</div>';
    $('attendance-list').innerHTML=html;
    $('attendance-list').querySelectorAll('[data-open-order]').forEach(btn=>btn.addEventListener('click',()=>window.AdminPainel.abrirPedido(btn.dataset.openOrder)));
  }
  async function changeStatus(orderId,status,note) {
    if(!orderId||!status)return;
    try {
      await window.AdminPainel.postarAcao('adminUpdateStatus',{orderId,status,note:note||'Atualizado no quadro Kanban.'});
      toast('Etapa do pedido atualizada.');
      await window.AdminPainel.carregarPainel({silencioso:true});
    } catch(error){toast(error.message||'Não foi possível atualizar o pedido.');}
  }
  function renderKanban() {
    if(!data||!$('kanban-board'))return;
    const statuses=data.statuses||[],orders=data.orders||[];
    const html=statuses.map(status=>{
      const items=orders.filter(o=>o.status===status);
      return '<section class="kanban-column" data-status="'+esc(status)+'"><header><strong>'+esc(status)+'</strong><span>'+items.length+'</span></header><div class="kanban-dropzone" data-drop-status="'+esc(status)+'">'+
        items.map(o=>'<article class="kanban-card" draggable="true" data-kanban-order="'+esc(o.id)+'"><strong>'+esc(o.name||o.id)+'</strong><small>'+esc(o.id)+' · '+esc(o.createdAt||'')+'</small>'+(o.total!==undefined?'<b>'+money(o.total)+'</b>':'')+
        (o.items&&o.items.length?'<small>'+esc(o.items.map(x=>(x.quantity||1)+'x '+x.name).join(', '))+'</small>':'')+
        '<label>Alterar etapa<select data-kanban-status="'+esc(o.id)+'">'+statuses.map(s=>'<option value="'+esc(s)+'" '+(s===o.status?'selected':'')+'>'+esc(s)+'</option>').join('')+'</select></label><button class="button button-ghost" type="button" data-open-order="'+esc(o.id)+'">Detalhes</button></article>').join('')+'</div></section>';
    }).join('');
    $('kanban-board').innerHTML=html||'<div class="empty-state">Nenhum pedido disponível.</div>';
    $('kanban-board').querySelectorAll('[data-kanban-status]').forEach(select=>select.addEventListener('change',()=>changeStatus(select.dataset.kanbanStatus,select.value)));
    $('kanban-board').querySelectorAll('[data-open-order]').forEach(btn=>btn.addEventListener('click',()=>window.AdminPainel.abrirPedido(btn.dataset.openOrder)));
    let dragged='';
    $('kanban-board').querySelectorAll('[data-kanban-order]').forEach(card=>{
      card.addEventListener('dragstart',()=>{dragged=card.dataset.kanbanOrder;card.classList.add('is-dragging');});
      card.addEventListener('dragend',()=>card.classList.remove('is-dragging'));
    });
    $('kanban-board').querySelectorAll('[data-drop-status]').forEach(zone=>{
      zone.addEventListener('dragover',event=>event.preventDefault());
      zone.addEventListener('drop',event=>{event.preventDefault();if(dragged)changeStatus(dragged,zone.dataset.dropStatus,'Movido entre etapas no quadro Kanban.');dragged='';});
    });
  }
  function renderProduction() {
    if(!data||!$('production-list'))return;
    const items=data.production&&data.production.items||[];
    $('production-list').innerHTML=items.length?'<div class="production-grid">'+items.map(x=>'<article class="production-item"><span>'+esc(x.name)+'</span><small>'+esc(x.size)+'</small><strong>'+Number(x.quantity||0)+'</strong><small>unidade(s)</small></article>').join('')+'</div>':'<div class="empty-state">Ainda não há itens em pedidos confirmados, em preparação ou prontos para entrega.</div>';
    const notes=data.production&&data.production.notes||[];
    $('production-notes').innerHTML=notes.length?notes.map(x=>'<article class="queue-row"><div><strong>'+esc(x.orderId)+'</strong><small>'+esc(x.note)+'</small></div></article>').join(''):'<div class="empty-state">Nenhuma observação especial cadastrada nos pedidos em produção.</div>';
  }
  function printProduction() {
    const items=data&&data.production&&data.production.items||[];
    const notes=data&&data.production&&data.production.notes||[];
    const win=window.open('','_blank');if(!win){toast('Permita pop-ups para imprimir o mapa.');return;}
    win.document.write('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Mapa de produção</title><style>body{font:14px Arial;margin:28px}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #ccc;text-align:left}</style><h1>Tempero da Ilma · Mapa de produção</h1><p>Pedidos confirmados, em preparação e prontos para entrega.</p><table><thead><tr><th>Sabor</th><th>Tamanho</th><th>Quantidade</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.size)+'</td><td>'+Number(x.quantity)+'</td></tr>').join('')+'</tbody></table><h2>Observações especiais</h2>'+notes.map(x=>'<p><b>'+esc(x.orderId)+':</b> '+esc(x.note)+'</p>').join('')+'<script>window.onload=function(){window.print()}<\/script></html>');
    win.document.close();
  }
  function renderCatalogExtras() {
    if(!data)return;
    const catalog=data.catalog||[];
    const groups={};
    catalog.filter(x=>x.tipo==='AVULSA').forEach(x=>{
      if(!groups[x.nome])groups[x.nome]={nome:x.nome,categoria:x.categoria,values:{}};
      groups[x.nome].values[x.tamanho]=x;
    });
    const keys=Object.keys(groups);
    $('catalog-compare').innerHTML=keys.length?'<div class="table-scroll"><table class="admin-table"><thead><tr><th>Sabor</th><th>Categoria</th><th>300g</th><th>350g</th><th>500g</th></tr></thead><tbody>'+keys.sort().map(k=>{
      const g=groups[k];return '<tr><td>'+esc(g.nome)+'</td><td>'+esc(g.categoria)+'</td>'+['300g','350g','500g'].map(size=>{const x=g.values[size];return '<td>'+(x?money(x.preco)+(x.ativo?'':' · inativo'):'—')+'</td>';}).join('')+'</tr>';
    }).join('')+'</tbody></table></div>':'<div class="empty-state">Nenhuma marmita avulsa no catálogo.</div>';
    const select=$('schedule-catalog-id');
    if(select) {
      const current=select.value;
      select.innerHTML=catalog.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.nome)+' · '+esc(x.tipo==='COMBO'?'Combo':x.tamanho)+'</option>').join('');
      if(current)select.value=current;
    }
    $('catalog-schedules').innerHTML=(data.schedules||[]).length?(data.schedules||[]).map(x=>'<article class="queue-row"><div><strong>'+esc(x.catalogId)+'</strong><small>'+esc(x.active?'Ativar':'Desativar')+' em '+esc(x.effectiveAt)+'</small></div><span class="status-pill">Programado</span></article>').join(''):'<p class="muted-note">Não há alterações futuras programadas.</p>';
    const history=data.catalogHistory||[];
    $('catalog-history').innerHTML=history.length?'<div class="table-scroll"><table class="admin-table"><thead><tr><th>Data</th><th>Produto</th><th>Preço anterior</th><th>Preço novo</th><th>Disponibilidade</th><th>Responsável</th></tr></thead><tbody>'+history.map(x=>'<tr><td>'+esc(x.createdAt)+'</td><td>'+esc(x.catalogId)+'</td><td>'+money(x.oldPrice)+'</td><td>'+money(x.newPrice)+'</td><td>'+(x.oldActive?'Ativo':'Inativo')+' → '+(x.newActive?'Ativo':'Inativo')+'</td><td>'+esc(x.responsible)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted-note">As próximas alterações de preço e disponibilidade aparecerão aqui.</p>';
  }
  function parseDatePt(value) {
    const m=String(value||'').match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    return m?m[3]+'-'+m[2]+'-'+m[1]:'';
  }
  function attachOrderCheckboxes() {
    const list=$('orders-list');if(!list)return;
    list.querySelectorAll('.order-card').forEach(card=>{
      if(card.querySelector('.order-row-select'))return;
      const id=card.dataset.orderId;
      const label=document.createElement('label');label.className='order-select-label';
      const cb=document.createElement('input');cb.type='checkbox';cb.className='order-row-select';cb.value=id;cb.setAttribute('aria-label','Selecionar pedido '+id);
      cb.addEventListener('change',()=>{if(cb.checked)selectedOrders.add(id);else selectedOrders.delete(id);updateSelectedCount();});
      label.appendChild(cb);card.prepend(label);
    });
  }
  function applyAdvancedOrderFilters() {
    const list=$('orders-list');if(!list)return;
    const from=$('filter-date-from')?.value||'',to=$('filter-date-to')?.value||'';
    const hood=($('filter-neighborhood')?.value||'').toLowerCase().trim();
    const payment=$('filter-payment')?.value||'';
    const min=$('filter-min-total')?.value===''?null:Number($('filter-min-total').value);
    const max=$('filter-max-total')?.value===''?null:Number($('filter-max-total').value);
    list.querySelectorAll('.order-card').forEach(card=>{
      const day=parseDatePt(card.dataset.created),neighborhood=(card.dataset.neighborhood||'').toLowerCase(),method=card.dataset.payment||'',total=Number(card.dataset.total||0);
      const visible=(!from||day>=from)&&(!to||day<=to)&&(!hood||neighborhood.includes(hood))&&(!payment||method===payment)&&(min===null||total>=min)&&(max===null||total<=max);
      card.hidden=!visible;
    });
  }
  function updateSelectedCount() {
    const visible=Array.from($('orders-list')?.querySelectorAll('.order-card')||[]).filter(card=>!card.hidden);
    visible.forEach(card=>{const cb=card.querySelector('.order-row-select');if(cb&&cb.checked)selectedOrders.add(cb.value);});
    if($('selected-orders-count'))$('selected-orders-count').textContent=selectedOrders.size+' selecionado(s)';
    const all=$('select-all-orders');
    if(all)all.checked=visible.length>0&&visible.every(card=>card.querySelector('.order-row-select')?.checked);
  }
  function renderBulkStatus() {
    const select=$('bulk-status');if(!select||!data)return;
    const current=select.value;
    select.innerHTML='<option value="">Novo status em lote…</option>'+(data.statuses||[]).map(s=>'<option value="'+esc(s)+'">'+esc(s)+'</option>').join('');
    select.value=current;
  }
  async function applyBulk() {
    const ids=Array.from(selectedOrders);
    const status=$('bulk-status').value;
    if(!ids.length||!status){toast('Selecione pedidos e um novo status.');return;}
    if(ids.length>50){toast('Selecione no máximo 50 pedidos por vez.');return;}
    if(!window.confirm('Atualizar '+ids.length+' pedido(s) para "'+status+'"?'))return;
    try {
      const result=await window.AdminPainel.postarAcao('adminBulkUpdate',{orderIds:ids,status});
      toast(result.message||'Ações em lote concluídas.');
      selectedOrders.clear();
      await window.AdminPainel.carregarPainel({silencioso:true});
    } catch(error){toast(error.message||'Não foi possível atualizar os pedidos.');}
  }
  function exportCsv(filename,rows) {
    const csv=rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(';')).join('\r\n');
    const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  async function gerarRelatorio(event) {
    if(event)event.preventDefault();
    const from=$('report-from').value,to=$('report-to').value;
    if(!from||!to||from>to){toast('Informe um período válido.');return;}
    try {
      const result=await jsonp('adminReport',{token:token(),from:from,to:to});
      if(!result||!result.ok)throw new Error(result&&result.message||'Não foi possível gerar o relatório.');
      lastReport=result;renderReport(result);$('report-export').disabled=false;
    } catch(error){toast(error.message||'Falha ao consultar relatório.');}
  }
  function renderReport(r) {
    const status=Object.keys(r.statuses||{}).map(k=>'<tr><td>'+esc(k)+'</td><td>'+r.statuses[k]+'</td></tr>').join('');
    const payments=Object.keys(r.payments||{}).map(k=>'<tr><td>'+esc(k)+'</td><td>'+money(r.payments[k])+'</td></tr>').join('');
    const hoods=Object.keys(r.neighborhoods||{}).sort((a,b)=>r.neighborhoods[b]-r.neighborhoods[a]).slice(0,12).map(k=>'<tr><td>'+esc(k)+'</td><td>'+r.neighborhoods[k]+'</td></tr>').join('');
    const products=(r.products||[]).slice(0,20).map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.size)+'</td><td>'+x.quantity+'</td><td>'+money(x.total)+'</td></tr>').join('');
    $('report-results').innerHTML='<div class="report-kpis"><article><small>Pedidos no período</small><strong>'+Number(r.orders||0)+'</strong></article><article><small>Não cancelados</small><strong>'+Number(r.validOrders||0)+'</strong></article><article><small>Valor dos pedidos não cancelados</small><strong>'+money(r.orderValue)+'</strong></article><article><small>Ticket médio</small><strong>'+money(r.averageTicket)+'</strong></article></div><p class="muted-note">Valores representam pedidos registrados, não confirmação de recebimento ou pagamento.</p><div class="report-grid"><section><h3>Status</h3><table class="admin-table"><tbody>'+status+'</tbody></table></section><section><h3>Formas de pagamento</h3><table class="admin-table"><tbody>'+payments+'</tbody></table></section><section><h3>Bairros</h3><table class="admin-table"><tbody>'+hoods+'</tbody></table></section><section><h3>Produtos mais solicitados</h3><table class="admin-table"><tbody>'+products+'</tbody></table></section></div>';
  }
  function exportReport() {
    if(!lastReport)return;
    const r=lastReport,rows=[['Indicador','Valor'],['Período',r.from+' a '+r.to],['Pedidos',r.orders],['Pedidos não cancelados',r.validOrders],['Valor dos pedidos não cancelados',r.orderValue],['Ticket médio',r.averageTicket],[],['Status','Quantidade']];
    Object.keys(r.statuses||{}).forEach(k=>rows.push([k,r.statuses[k]]));
    rows.push([],['Forma de pagamento','Valor']);Object.keys(r.payments||{}).forEach(k=>rows.push([k,r.payments[k]]));
    rows.push([],['Bairro','Pedidos']);Object.keys(r.neighborhoods||{}).forEach(k=>rows.push([k,r.neighborhoods[k]]));
    rows.push([],['Produto','Tamanho','Quantidade','Valor estimado']);(r.products||[]).forEach(x=>rows.push([x.name,x.size,x.quantity,x.total]));
    exportCsv('relatorio-tempero-ilma-'+r.from+'-'+r.to+'.csv',rows);
  }
  function mostrarChaveEquipe(titulo,username,accessKey) {
    const box=$('team-key-result');
    if(!box)return;
    box.hidden=false;
    box.innerHTML='<strong>'+esc(titulo)+' · copie a chave agora</strong><p><b>Usuário:</b> '+esc(username)+'</p><code>'+esc(accessKey)+'</code><button class="button button-ghost" id="copy-team-key" type="button">Copiar chave</button><small>Por segurança, a chave não será exibida novamente após sair desta tela. A chave anterior já foi invalidada.</small>';
    $('copy-team-key').addEventListener('click',()=>{
      if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(accessKey).then(()=>toast('Chave copiada.')).catch(()=>toast('Selecione e copie a chave manualmente.'));
      else toast('Selecione e copie a chave manualmente.');
    });
  }
  function renderTeam() {
    if(!data||!$('team-users'))return;
    const users=data.users||[];
    $('team-users').innerHTML=users.length?'<div class="table-scroll"><table class="admin-table"><thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Status</th><th>Último acesso</th><th>Ações</th></tr></thead><tbody>'+users.map(u=>'<tr><td>'+esc(u.name)+'</td><td>'+esc(u.username)+'</td><td>'+esc(u.role)+'</td><td>'+(u.active?'Ativo':'Desativado')+'</td><td>'+esc(u.lastLogin||'—')+'</td><td><div class="team-user-actions"><button class="button button-ghost" type="button" data-reset-user="'+esc(u.id)+'" data-username="'+esc(u.username)+'">Redefinir chave</button><button class="button button-ghost" type="button" data-toggle-user="'+esc(u.id)+'" data-active="'+(!u.active)+'">'+(u.active?'Desativar':'Reativar')+'</button></div></td></tr>').join('')+'</tbody></table></div>':'<div class="empty-state">Nenhum acesso de equipe cadastrado.</div>';
    $('team-users').querySelectorAll('[data-toggle-user]').forEach(btn=>btn.addEventListener('click',async()=>{
      const active=btn.dataset.active==='true';
      if(!window.confirm((active?'Reativar':'Desativar')+' este acesso?'))return;
      try{await window.AdminPainel.postarAcao('adminToggleStaff',{id:btn.dataset.toggleUser,active});toast('Acesso atualizado.');await window.AdminPainel.carregarPainel({silencioso:true});}
      catch(error){toast(error.message||'Não foi possível atualizar o acesso.');}
    }));
    $('team-users').querySelectorAll('[data-reset-user]').forEach(btn=>btn.addEventListener('click',async()=>{
      const username=btn.dataset.username;
      if(!window.confirm('Gerar uma nova chave para '+username+'? A chave atual deixará de funcionar imediatamente.'))return;
      btn.disabled=true;
      try{
        const result=await window.AdminPainel.postarAcao('adminResetStaffKey',{id:btn.dataset.resetUser});
        mostrarChaveEquipe('Nova chave gerada',result.user&&result.user.username||username,result.accessKey);
        toast(result.message||'Chave redefinida.');
        await window.AdminPainel.carregarPainel({silencioso:true});
      }catch(error){toast(error.message||'Não foi possível redefinir a chave.');}
      finally{btn.disabled=false;}
    }));
  }
  function renderManualOrderOptions() {
    if(!data)return;
    $('manual-neighborhood').innerHTML='<option value="">Selecione o bairro</option>'+(data.freights||[]).map(x=>'<option value="'+esc(x.neighborhood)+'">'+esc(x.neighborhood)+' · '+money(x.fee)+'</option>').join('');
    $('manual-combo').innerHTML='<option value="">Selecione o combo</option>'+(data.catalog||[]).filter(x=>x.tipo==='COMBO'&&x.ativo).map(x=>'<option value="'+esc(x.id)+'" data-qty="'+x.quantidade+'" data-category="'+esc(x.categoria)+'" data-price="'+x.preco+'">'+esc(x.nome)+' · '+money(x.preco)+'</option>').join('');
    renderManualFlavors();
  }
  function selectedCombo() {
    const select=$('manual-combo'),option=select&&select.selectedOptions[0];
    if(!option||!option.value)return null;
    return {id:option.value,qty:Number(option.dataset.qty||0),category:option.dataset.category,price:Number(option.dataset.price||0)};
  }
  function renderManualFlavors() {
    const combo=selectedCombo(),root=$('manual-flavors');
    if(!root)return;
    if(!combo){root.innerHTML='<p class="muted-note">Selecione um combo para escolher os sabores.</p>';return;}
    const flavors=(data.products||[]).filter(x=>x.category===combo.category);
    root.innerHTML='<p><b>Distribua '+combo.qty+' unidade(s) entre os sabores:</b></p>'+(flavors.length?flavors.map(x=>'<label class="manual-flavor-row"><span>'+esc(x.name)+'</span><input type="number" min="0" max="'+combo.qty+'" step="1" value="0" data-manual-flavor="'+esc(x.id)+'" data-name="'+esc(x.name)+'"></label>').join(''):'<p class="muted-note">Não há sabores ativos nesta categoria.</p>');
    root.querySelectorAll('[data-manual-flavor]').forEach(input=>input.addEventListener('input',updateManualTotal));
    updateManualTotal();
  }
  function updateManualTotal() {
    const combo=selectedCombo();if(!combo)return;
    let qty=0;document.querySelectorAll('[data-manual-flavor]').forEach(input=>qty+=Math.max(0,Number(input.value)||0));
    const hood=$('manual-neighborhood').value,freight=(data.freights||[]).find(x=>x.neighborhood===hood);
    const total=combo.price+(freight?Number(freight.fee):0);
    $('manual-total-preview').textContent='Quantidade escolhida: '+qty+'/'+combo.qty+' · Combo: '+money(combo.price)+' · Frete: '+money(freight?freight.fee:0)+' · Total estimado: '+money(total)+' (o servidor recalcula antes de gravar).';
  }
  function abrirManualOrder() {
    renderManualOrderOptions();
    $('manual-order-modal').hidden=false;
    $('manual-order-modal').querySelector('#manual-name').focus();
  }
  function fecharManualOrder() { $('manual-order-modal').hidden=true; }
  async function salvarManualOrder(event) {
    event.preventDefault();
    const combo=selectedCombo();if(!combo){toast('Selecione um combo.');return;}
    const flavors={};let count=0;
    document.querySelectorAll('[data-manual-flavor]').forEach(input=>{const n=Number(input.value)||0;if(n>0){flavors[input.dataset.manualFlavor]=n;count+=n;}});
    if(count!==combo.qty){toast('A soma dos sabores precisa ser exatamente '+combo.qty+'.');return;}
    const payload={
      customer:{name:$('manual-name').value.trim(),phone:$('manual-phone').value,cep:$('manual-cep').value,
        rua:$('manual-street').value.trim(),numero:$('manual-number').value.trim(),comp:$('manual-complement').value.trim(),bairro:$('manual-neighborhood').value},
      notificationsOptIn:$('manual-optin').checked,payment:$('manual-payment').value,changeFor:$('manual-change').value,
      observations:$('manual-observations').value,combos:[{comboId:combo.id,flavors:flavors,obs:$('manual-observations').value}]
    };
    try {
      const result=await window.AdminPainel.postarAcao('adminCreateOrder',payload);
      toast('Pedido '+result.orderId+' cadastrado. Ele está aguardando confirmação.');
      $('manual-order-form').reset();fecharManualOrder();
      await window.AdminPainel.carregarPainel({silencioso:true});
    } catch(error){toast(error.message||'Não foi possível cadastrar o pedido.');}
  }
  function initFilters() {
    const ids=['filter-date-from','filter-date-to','filter-neighborhood','filter-payment','filter-min-total','filter-max-total'];
    ids.forEach(id=>$(id)?.addEventListener('input',()=>{
      selectedOrders.clear();
      $('orders-list')?.querySelectorAll('.order-row-select').forEach(cb=>cb.checked=false);
      applyAdvancedOrderFilters();updateSelectedCount();
    }));
    $('orders-list')?.addEventListener('change',event=>{if(event.target.matches('.order-row-select'))updateSelectedCount();});
    $('select-all-orders')?.addEventListener('change',()=>{
      const cards=Array.from($('orders-list').querySelectorAll('.order-card')).filter(x=>!x.hidden);
      cards.forEach(card=>{const cb=card.querySelector('.order-row-select');if(cb){cb.checked=$('select-all-orders').checked;if(cb.checked)selectedOrders.add(cb.value);else selectedOrders.delete(cb.value);}});
      updateSelectedCount();
    });
    $('bulk-apply')?.addEventListener('click',applyBulk);
    $('search-orders')?.addEventListener('input',()=>window.setTimeout(()=>{selectedOrders.clear();attachOrderCheckboxes();applyAdvancedOrderFilters();updateSelectedCount();},0));
    $('filter-status')?.addEventListener('change',()=>window.setTimeout(()=>{selectedOrders.clear();attachOrderCheckboxes();applyAdvancedOrderFilters();updateSelectedCount();},0));
  }
  function refreshAll() {
    if(!data)return;
    selectedOrders.clear();
    applyPermissions();renderOverview();renderAttendance();renderKanban();renderProduction();
    renderCatalogExtras();renderBulkStatus();renderTeam();renderManualOrderOptions();
    attachOrderCheckboxes();applyAdvancedOrderFilters();updateSelectedCount();
  }
  document.addEventListener('DOMContentLoaded',()=>{
    initFilters();
    document.querySelectorAll('[data-jump-tab]').forEach(button=>button.addEventListener('click',()=>window.AdminPainel&&window.AdminPainel.ativarAba(button.dataset.jumpTab)));
    $('catalog-schedule-form')?.addEventListener('submit',async event=>{
      event.preventDefault();
      const local=$('schedule-catalog-date').value;
      const dt=new Date(local);
      if(!local||isNaN(dt.getTime())){toast('Informe a data e o horário da programação.');return;}
      try{
        await window.AdminPainel.postarAcao('adminScheduleCatalog',{id:$('schedule-catalog-id').value,active:$('schedule-catalog-active').value==='true',effectiveAt:dt.toISOString()});
        toast('Disponibilidade programada.');await window.AdminPainel.carregarPainel({silencioso:true});
      }catch(error){toast(error.message||'Não foi possível programar a alteração.');}
    });
    $('team-create-form')?.addEventListener('submit',async event=>{
      event.preventDefault();
      try{
        const result=await window.AdminPainel.postarAcao('adminCreateStaff',{name:$('team-name').value.trim(),username:$('team-username').value.trim().toLowerCase(),role:$('team-role').value});
        mostrarChaveEquipe('Acesso criado',result.user.username,result.accessKey);
        $('team-create-form').reset();await window.AdminPainel.carregarPainel({silencioso:true});
      }catch(error){toast(error.message||'Não foi possível criar o acesso.');}
    });
    $('report-form')?.addEventListener('submit',gerarRelatorio);
    $('report-export')?.addEventListener('click',exportReport);
    $('production-print')?.addEventListener('click',printProduction);
    $('manual-order-open')?.addEventListener('click',abrirManualOrder);
    $('manual-order-close')?.addEventListener('click',fecharManualOrder);
    $('manual-order-modal')?.addEventListener('click',event=>{if(event.target===$('manual-order-modal'))fecharManualOrder();});
    $('manual-order-form')?.addEventListener('submit',salvarManualOrder);
    $('manual-combo')?.addEventListener('change',renderManualFlavors);
    $('manual-neighborhood')?.addEventListener('change',updateManualTotal);
    $('manual-payment')?.addEventListener('change',()=>$('manual-change-wrap').hidden=$('manual-payment').value!=='Dinheiro');
    window.addEventListener('admin:data-loaded',event=>{
      data=event.detail;refreshAll();
      if(!reportInicializado&&data.permissions&&data.permissions.reports){reportInicializado=true;gerarRelatorio();}
    });
    window.addEventListener('admin:logout',()=>{data=null;selectedOrders.clear();lastReport=null;});
    const list=$('orders-list');
    if(list&&window.MutationObserver)new MutationObserver(()=>{if(!data)return;attachOrderCheckboxes();applyAdvancedOrderFilters();}).observe(list,{childList:true});
    // Intervalo inicial do relatório: mês corrente; a consulta aguarda autenticação.
    const now=new Date(),first=new Date(now.getFullYear(),now.getMonth(),1);
    const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
    if($('report-from'))$('report-from').value=iso(first);
    if($('report-to'))$('report-to').value=iso(now);
  });
})();