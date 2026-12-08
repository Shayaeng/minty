import * as Inventory from './account-inventory.js';
import { accountGrouping } from './account-types.js';
(function () {
    const el = id => document.getElementById(id);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let accounts = [], users = [], persons = [], groups = {}, selected = '', category = '';
    try { selected = localStorage.getItem('minty_accounts_person') || ''; } catch {}
    const fields = [['holder_name', 'Owner / holder'], ['beneficiary_name', 'Beneficiary'], ['responsible_adult_name', 'Responsible adult']];
    const household = a => users.find(u => u.key === a.owner)?.label || a.owner;
    const key = s => s.trim().toLocaleLowerCase();
    const ids = a => [a.owner, ...JSON.parse(a.holder_ids || '[]'), a.beneficiary_id, a.responsible_adult_id].filter(Boolean);
    const legacy = a => [JSON.parse(a.holder_ids || '[]').length ? null : a.holder_name, a.beneficiary_id ? null : a.beneficiary_name, a.responsible_adult_id ? null : a.responsible_adult_name].filter(Boolean);
    const money = (v, c) => v == null ? 'Not available' : new Intl.NumberFormat(undefined, { style: 'currency', currency: /^[A-Z]{3}$/.test(c || '') ? c : 'USD' }).format(v);
    async function api(path, options) { const r = await fetch(path, options), b = await r.json(); if (!r.ok)
        throw Error(b.detail || 'Unable to load accounts'); return b; }
    const totals = rows => Inventory.balances(rows.filter(a => !a.excluded));
    const collapseKey = 'minty_account_sections:' + (typeof window !== 'undefined' ? window.MintyPurpose?.current || 'personal' : 'personal');
    let collapsed = {}, search = '';
    try { const saved = JSON.parse(localStorage.getItem(collapseKey) || '{}'); if (saved && typeof saved === 'object' && !Array.isArray(saved)) collapsed = saved; } catch {}
    const persist = () => { try { localStorage.setItem(collapseKey, JSON.stringify(collapsed)); } catch {} };
    const openAttr = (id, fallback = true) => (typeof collapsed[id] === 'boolean' ? !collapsed[id] : fallback) ? ' open' : '';
    const dateOf = a => a.is_manual ? a.balance_as_of || 'Unknown' : a.updated_at ? a.updated_at.slice(0, 10) : 'Unknown';
    function row(a) {
        const holder = a.holder_name || 'Not specified';
        return `<details class="account-card account-row" data-account-id="${a.id}"><summary class="account-row-summary"><span class="chevron" aria-hidden="true"></span><h2>${esc(a.name || 'Account')}</h2><span class="row-institution">${esc(a.institution_manual || a.institution_name || 'Institution not specified')}</span><span class="row-holder">Holder: ${esc(holder)}</span><span class="row-type">${esc(accountGrouping(a).label)}</span><strong class="row-balance">${a.inventory_only ? 'Not tracked' : esc(money(a.balance_current, a.currency) + ' ' + (a.currency || 'USD'))}${a.excluded ? '<small>Excluded from totals</small>' : ''}</strong><span class="row-date">${esc(a.updated_at ? a.updated_at.slice(0, 10) : 'Unknown')}<small>Last updated</small>${a.is_manual ? `<small>Balance as of ${esc(a.balance_as_of || 'Unknown')}</small>` : ''}</span></summary>
        <div class="account-row-details"><p>${a.is_manual ? 'Manual' : 'Connected'}${a.inventory_only ? ' · Inventory only' : ''}${a.account_status === 'closed' ? ' · Closed' : ''}${a.excluded ? ' · Excluded from totals' : ''}</p><dl><dt>Institution</dt><dd>${esc(a.institution_manual || a.institution_name || 'Not specified')}</dd><dt>Account type</dt><dd>${esc(accountGrouping(a).label)}</dd><dt>Household person</dt><dd>${esc(household(a))}</dd>${fields.map(([f, l]) => `<dt>${l}</dt><dd>${esc(a[f] || 'Not specified')}</dd>`).join('')}<dt>${a.is_manual ? 'Balance as of' : 'Balance synced'}</dt><dd>${esc(dateOf(a))}</dd><dt>Record updated</dt><dd>${esc(a.updated_at || 'Unknown')}</dd>${a.closed_date ? `<dt>Closed date</dt><dd>${esc(a.closed_date)}</dd>` : ''}${a.mask ? `<dt>Last four</dt><dd>${esc(a.mask)}</dd>` : ''}</dl>${a.notes ? `<p>${esc(a.notes)}</p>` : ''}<div class="bonus-summary" data-bonus-summary="${a.id}"></div>
        <div class="account-actions"><button type="button" class="pill" data-move-purpose="${a.id}" data-target-purpose="${a.purpose === 'personal' ? 'churning' : 'personal'}">Move to ${a.purpose === 'personal' ? 'Churning' : 'Personal'}</button><button type="button" class="pill" data-open-bonus="${a.id}">Opening &amp; bonus details</button>${a.is_manual ? `<a href="/manual.html?edit=${a.id}">Edit balance &amp; details</a>` : ''}${a.login_url && /^https?:\/\//i.test(a.login_url) ? `<a href="${esc(a.login_url)}" target="_blank" rel="noopener noreferrer">Account login</a>` : ''}<button type="button" class="pill" data-edit-people="${a.id}">Edit relationships</button></div></div></details>`;
    }
    function subtotal(rows, mode, section) {
        return [...Inventory.balances(rows)].map(([c, t]) => {
            const value = section === 'credit' ? t.debts : t.assets - t.debts;
            const tracked = rows.some(a => (a.currency || 'USD') === c && !a.inventory_only);
            const amount = mode === 'inventory' || !tracked ? 'Balances not tracked' : !t.included ? 'All balances excluded' : t.missing === t.included ? 'Balance unknown' : `${money(value, c)} ${c}${section === 'credit' ? ' owed' : ''}${t.missing ? ' known subtotal' : ''}`;
            return `<span>${esc(amount)} · ${t.count} ${esc(c)} account${t.count === 1 ? '' : 's'}${t.excluded ? ` · ${t.excluded} excluded` : ''}${t.missing ? ` · ${t.missing} balance unknown` : ''}</span>`;
        }).join('');
    }
    function section(id, label, rows, content, mode, categoryId, defaultOpen = true, subgroup = false) {
        return `<details class="account-section${subgroup ? ' account-subgroup' : ''}" data-collapse-key="${id}"${openAttr(id, defaultOpen)}><summary><span class="chevron" aria-hidden="true"></span><span class="section-name">${esc(label)}</span><span class="section-count">${rows.length} account${rows.length === 1 ? '' : 's'}</span><span class="section-totals">${mode === 'archive' ? `<small>${categoryId === 'credit' ? 'Archived amount owed' : 'Archived net balance'}</small>` : ''}${subtotal(rows, mode, categoryId)}</span></summary><div class="section-content">${content}</div></details>`;
    }
    function categoriesTree(tree, mode) {
        return tree.map(s => section(`${mode}/${s.id}`, s.label, s.rows, s.groups.map(g => section(`${mode}/${s.id}/${g.id}`, g.label, g.rows, g.rows.map(row).join(''), mode, s.id, true, true)).join(''), mode, s.id)).join('');
    }
    function render() {
        const names = new Map(persons.filter(p => !p.archived || accounts.some(a => ids(a).includes(p.id))).map(p => [p.id, p.label + (p.archived ? ' (archived)' : '')]));
        for (const a of accounts) for (const name of legacy(a)) names.set('legacy:' + key(name), name + ' (legacy relationship)');
        el('people').innerHTML = `<button type="button" data-person="" aria-pressed="${!selected}">Everyone</button>` + [...names].map(([k, n]) => `<button type="button" data-person="${esc(k)}" aria-pressed="${selected === k}">${esc(n)}</button>`).join('');
        const rows = [...new Map(accounts.filter(a => !selected || ids(a).includes(selected) || legacy(a).some(name => 'legacy:' + key(name) === selected)).map(a => [a.id, a])).values()];
        const active = rows.filter(a => !a.inventory_only && a.account_status !== 'closed');
        const ts = totals(active);
        el('totals').innerHTML = ts.size ? [...ts].map(([c, t]) => `<article class="balance-total"><h2>${esc(c)} · Overall net worth</h2>Assets<strong>${esc(money(t.assets, c))}</strong>Debts<strong>${esc(money(t.debts, c))}</strong>Net worth<strong>${esc(money(t.assets - t.debts, c))}</strong><p>${t.count} account(s)${t.missing ? ` · ${t.missing} without a balance` : ''}</p></article>`).join('') : '<p>No included open account balances yet.</p>';
        el('categories').innerHTML = Object.entries(groups).map(([g, label]) => { const list = active.filter(a => !a.excluded && Inventory.filterGroup(a) === g), sums = totals(list); return `<button type="button" class="summary-category" data-category="${g}" aria-pressed="${category === g}">${esc(label)}<small> · ${list.length} included account(s)</small>${sums.size ? [...sums].map(([c, t]) => `<strong>${esc(money(g === 'debts' ? t.debts : t.assets - t.debts, c))} ${esc(c)}</strong>`).join('') : '<strong>No accounts</strong>'}</button>`; }).join('');
        el('categoryFilter').innerHTML = category ? `Showing ${esc(groups[category])}. <button type="button" class="pill" id="clearCategory">Show all accounts</button>` : '';
        const visible = rows.filter(a => (!category || Inventory.filterGroup(a) === category) && Inventory.matchesSearch(a, search));
        const tree = Inventory.sectionTree(visible);
        const inventoryRows = tree.inventory.flatMap(s => s.rows), archiveRows = tree.archive.flatMap(s => s.rows);
        el('accountList').innerHTML = visible.length ? categoriesTree(tree.active, 'active')
            + (inventoryRows.length ? section('inventory', 'Account inventory — balances not tracked', inventoryRows, categoriesTree(tree.inventory, 'inventory'), 'inventory') : '')
            + (archiveRows.length ? section('archive', 'Closed accounts archive', archiveRows, categoriesTree(tree.archive, 'archive'), 'archive', null, false) : '')
            : '<p class="account-empty">No saved accounts match this view. Add an account or clear the filters.</p>';
        if (typeof window !== 'undefined') window.MintyBonuses?.decorate();
        if (document.dispatchEvent && typeof CustomEvent !== 'undefined') document.dispatchEvent(new CustomEvent('minty:accounts-filter', { detail: { accountIds: visible.map(a => a.id) } }));
    }
    el('accountSearch').oninput = e => { search = e.target.value; render(); };
    el('accountList').addEventListener?.('toggle', e => {
        const node = e.target;
        if (!node.dataset.collapseKey || !node.isConnected) return;
        // Ignore the initial toggle produced by rendering an open <details>.
        const fallback = node.dataset.collapseKey !== 'archive';
        if (node.open === (typeof collapsed[node.dataset.collapseKey] === 'boolean' ? !collapsed[node.dataset.collapseKey] : fallback)) return;
        collapsed[node.dataset.collapseKey] = !node.open; persist();
    }, true);
    function expandAll(open) {
        el('accountList').querySelectorAll('[data-collapse-key]').forEach(node => { collapsed[node.dataset.collapseKey] = !open; node.open = open; });
        persist();
    }
    el('expandSections').onclick = () => expandAll(true);
    el('collapseSections').onclick = () => expandAll(false);
    document.addEventListener?.('minty:account-lifecycle', e => {
        const a = accounts.find(a => a.id === e.detail.account_id);
        if (a) { a.account_status = e.detail.account_status; a.closed_date = e.detail.closed_date; render(); }
    });

    el('people').onclick = e => { const b = e.target.closest('[data-person]'); if (b) {
        selected = b.dataset.person;
        try { localStorage.setItem('minty_accounts_person', selected); } catch {}
        render();
    } };
    el('categories').onclick = e => { const b = e.target.closest('[data-category]'); if (b) {
        category = category === b.dataset.category ? '' : b.dataset.category;
        render();
    } };
    el('categoryFilter').onclick = e => { if (e.target.closest('#clearCategory')) {
        category = '';
        render();
    } };
    el('accountList').onclick = e => {
        const move=e.target.closest('[data-move-purpose]');if(move){window.MintyPurpose.move(Number(move.dataset.movePurpose),move.dataset.targetPurpose);return;}
        const bonus=e.target.closest('[data-open-bonus]'); if(bonus){window.MintyBonuses?.openAccount(Number(bonus.dataset.openBonus));return;} const b = e.target.closest('[data-edit-people]'); if (!b)
        return; const a = accounts.find(a => a.id === Number(b.dataset.editPeople)); el('peopleAccount').value = a.id; for (const f of ['holder_ids', 'beneficiary_id', 'responsible_adult_id']) {
        el(f).replaceChildren();
        if (f !== 'holder_ids')
            el(f).append(new Option('Not specified', ''));
        for (const p of persons) {
            const o = new Option(p.label + (p.archived ? ' (archived)' : ''), p.id);
            o.selected = f === 'holder_ids' ? JSON.parse(a.holder_ids || '[]').includes(p.id) : a[f] === p.id;
            o.disabled = !!p.archived && !o.selected;
            el(f).append(o);
        }
    } el('peopleError').textContent = ''; el('relationships').showModal(); };
    el('cancelPeople').onclick = () => el('relationships').close();
    el('peopleForm').onsubmit = async (e) => { e.preventDefault(); try {
        const body = { holder_ids: [...el('holder_ids').selectedOptions].map(o => o.value), beneficiary_id: el('beneficiary_id').value || null, responsible_adult_id: el('responsible_adult_id').value || null };
        await api(`/accounts/${el('peopleAccount').value}/people`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        accounts = await api('/accounts?view=all');
        render();
        el('relationships').close();
    }
    catch (e) {
        el('peopleError').textContent = e.message;
    } };
    Promise.all([api('/accounts?view=all'), api('/users'), api('/people'), api('/account-types')]).then(([a, u, p, c]) => { accounts = a; users = u; persons = p; groups = c.groups; render(); }).catch(e => { el('accountStatus').textContent = e.message; });
})();
