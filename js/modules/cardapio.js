/* Renderização do cardápio e dos combos. */
function renderFlavorsDisplay() {
    const grid = document.getElementById('flavors-display-grid');
    if (!grid) return;

    const modoLista = modoExibicaoPratos === 'lista';
    grid.className = modoLista
        ? 'flavors-display-grid flavors-display-grid--list'
        : 'flavors-display-grid flavors-display-grid--grid';
    grid.innerHTML = '';

    if (typeof atualizarContadorFavoritos === 'function') atualizarContadorFavoritos();

    const palavras = normalizarTexto(currentFlavorSearch).split(/\s+/).filter(Boolean);
    const filtered = availableFlavors
        .filter(flavor => {
            if (currentFlavorFilter === 'Todos') return true;
            if (currentFlavorFilter === 'Favoritos') return pratoEstaFavoritado(flavor.id);
            return flavor.tag === currentFlavorFilter;
        })
        .filter(flavor => {
            const alvo = normalizarTexto(flavor.name + ' ' + flavor.desc);
            return palavras.every(word => alvo.includes(word));
        });

    if (!filtered.length) {
        if (currentFlavorFilter === 'Favoritos' && !availableFlavors.some(flavor => pratoEstaFavoritado(flavor.id))) {
            grid.innerHTML = `
                <div class="flavor-card-empty col-span-full bg-white border border-dashed border-stone-300 rounded-2xl p-8 text-center space-y-3">
                    <div class="w-12 h-12 mx-auto rounded-full bg-rose-50 text-rose-500 flex items-center justify-center text-xl"><i class="fa-regular fa-heart"></i></div>
                    <p class="font-bold text-stone-800 text-sm">Sua lista de favoritos está vazia.</p>
                    <p class="text-xs text-stone-500">Toque no coração de um prato para guardá-lo aqui.</p>
                    <button type="button" onclick="filtrarPratos('Todos')" class="inline-flex items-center gap-2 bg-brand-secondary hover:bg-brand-accent text-white font-bold text-xs px-4 py-2.5 rounded-xl">Explorar cardápio</button>
                </div>`;
        } else {
            grid.innerHTML = `<p class="flavor-card-empty col-span-full text-center text-xs text-stone-500 py-6">Nenhum prato encontrado${currentFlavorSearch ? ` para "${escapeHtml(currentFlavorSearch)}"` : ''}.</p>`;
        }
        return;
    }

    filtered.forEach(flavor => {
        const el = document.createElement('article');
        const favorito = pratoEstaFavoritado(flavor.id);
        const idSeguro = escapeHtml(flavor.id);
        const nomeSeguro = escapeHtml(flavor.name);
        const descricaoSegura = escapeHtml(flavor.desc);
        const categoriaSegura = escapeHtml(flavor.tag);
        const imagemSegura = escapeHtml(flavor.img);

        const seloCategoria = `<span class="text-[9px] font-bold uppercase tracking-wider text-brand-secondary bg-emerald-50 px-2 py-0.5 rounded">${categoriaSegura}</span>`;
        const seloEmBreve = flavor.emBreve
            ? '<span class="badge-em-breve text-[9px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded">Em breve</span>'
            : '';
        const selos = seloCategoria + seloEmBreve;
        const botaoFavorito = `
            <button type="button" data-prato-id="${idSeguro}" onclick="alternarFavoritoPrato(this.dataset.pratoId)"
                class="prato-favorito-btn flavor-card__favorite w-9 h-9 shrink-0 rounded-full flex items-center justify-center transition ${favorito ? 'is-favorito' : 'bg-stone-100 text-stone-500 hover:text-rose-600'}"
                aria-label="${favorito ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}: ${nomeSeguro}"
                aria-pressed="${favorito}" title="${favorito ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}">
                <i class="${favorito ? 'fa-solid' : 'fa-regular'} fa-heart"></i>
            </button>`;
        const imagem = `
            <button type="button" data-prato-id="${idSeguro}" onclick="abrirDetalhesPrato(this.dataset.pratoId)"
                class="flavor-card__image-link rounded-lg focus:outline-none" aria-label="Ver detalhes de ${nomeSeguro}">
                <img loading="lazy" decoding="async" width="480" height="360" src="${imagemSegura}" alt="${nomeSeguro}" class="flavor-card__image">
            </button>`;
        const nome = `
            <button type="button" data-prato-id="${idSeguro}" onclick="abrirDetalhesPrato(this.dataset.pratoId)"
                class="flavor-card__name-link block text-left w-full">
                <h4 class="flavor-card__title font-bold text-stone-800">${nomeSeguro}</h4>
            </button>`;
        const descricao = `<p class="flavor-card__description text-stone-500">${descricaoSegura}</p>`;
        const avaliacao = `<div class="flavor-card__rating" data-rating-for="${idSeguro}">${htmlResumoAvaliacaoSabor(flavor.id)}</div>`;
        const adicionarAvulsa = !flavor.emBreve && flavor.disponivel !== false && tamanhosDisponiveisAvulsa(flavor).length > 0
            ? `<button type="button" data-prato-id="${idSeguro}" onclick="abrirAvulsasNoCarrinho(this.dataset.pratoId)" class="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1"><i class="fa-solid fa-cart-plus"></i> Adicionar avulsa</button>`
            : '';
        const acoes = `
            <div class="flavor-card__actions mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" data-prato-id="${idSeguro}" onclick="abrirDetalhesPrato(this.dataset.pratoId)" class="text-[10px] font-bold text-brand-secondary hover:underline inline-flex items-center gap-1">
                    Ver detalhes <i class="fa-solid fa-arrow-right text-[9px]"></i>
                </button>
                ${adicionarAvulsa}
            </div>`;

        if (modoLista) {
            el.className = 'flavor-card flavor-card--list bg-white rounded-xl border border-stone-200 shadow-sm';
            el.innerHTML = `
                <div class="flavor-card__layout">
                    ${imagem}
                    <div class="flavor-card__content">
                        <div class="flavor-card__header">
                            <div class="flavor-card__badges">${selos}</div>
                            ${botaoFavorito}
                        </div>
                        ${nome}
                        ${descricao}
                        ${avaliacao}
                        ${acoes}
                    </div>
                </div>`;
        } else {
            el.className = 'flavor-card flavor-card--grid bg-white rounded-xl border border-stone-200 shadow-sm';
            el.innerHTML = `
                <div class="flavor-card__media">
                    ${imagem}
                    ${botaoFavorito}
                </div>
                <div class="flavor-card__content">
                    <div class="flavor-card__badges">${selos}</div>
                    ${nome}
                    ${descricao}
                    ${avaliacao}
                    ${acoes}
                </div>`;
        }

        grid.appendChild(el);
    });
}

function renderCombos() {
    const grid = document.getElementById('combos-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const combosAtivos=combos.filter(combo=>combo.ativo!==false);
    if(!combosAtivos.length){grid.innerHTML='<p class="col-span-full text-center text-xs text-stone-500 py-6">Os combos estão temporariamente indisponíveis.</p>';return;}
    combosAtivos.forEach(combo => {
        const card = document.createElement('div');
        card.className = "bg-white rounded-2xl border border-stone-200 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col justify-between relative";
        card.innerHTML = `
            <div>
                <div class="h-44 w-full overflow-hidden relative">
                    <img loading="lazy" decoding="async" width="640" height="352" src="${combo.image}" alt="${combo.name}" class="w-full h-full object-cover">
                    <span class="absolute top-3 left-3 selo-img backdrop-blur-md text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider shadow-sm">${combo.qty} Marmitas (${combo.type})</span>
                    ${combo.destaque ? '<span class="absolute top-3 right-3 bg-amber-500 text-stone-900 text-[10px] font-extrabold px-2.5 py-1 rounded-full uppercase tracking-wider shadow-sm">Mais Vendido</span>' : ''}
                </div>
                <div class="p-4 space-y-2">
                    <h3 class="font-bold text-stone-800 text-lg">${combo.name}</h3>
                    <p class="text-stone-500 text-xs leading-relaxed">${combo.description}</p>
                </div>
            </div>
            <div class="p-4 pt-0 flex items-center justify-between border-t border-stone-100 mt-2">
                <div>
                    <span class="text-[10px] text-stone-400 block font-medium">Valor do Pacote</span>
                    <span class="text-base font-extrabold text-stone-800">R$ ${combo.price.toFixed(2).replace('.', ',')}</span>
                </div>
                <button onclick="openFlavorsModal('${combo.id}')" class="bg-brand-secondary hover:bg-brand-accent text-white font-bold text-xs px-4 py-2.5 rounded-xl transition flex items-center gap-1.5 shadow-sm"><i class="fa-solid fa-plus text-xs"></i> Montar & Adicionar</button>
            </div>`;
        grid.appendChild(card);
    });
}
