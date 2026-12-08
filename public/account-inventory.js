import { ACCOUNT_SECTIONS, accountGrouping } from './account-types.js';

export function balances(rows) {
    const currencies = new Map();
    for (const a of new Map(rows.map(a => [a.id, a])).values()) {
        const currency = a.currency || 'USD';
        if (!currencies.has(currency)) currencies.set(currency, { assets: 0, debts: 0, count: 0, included: 0, excluded: 0, missing: 0 });
        const t = currencies.get(currency);
        t.count++;
        if (a.excluded) { t.excluded++; continue; }
        if (a.inventory_only) continue;
        t.included++;
        if (a.balance_current == null) { t.missing++; continue; }
        if (a.account_type?.kind === 'debt') t.debts += a.balance_current;
        else t.assets += a.balance_current;
    }
    return currencies;
}

export function sectionTree(rows) {
    // Account IDs are the identity even when multiple household relationships match.
    const unique = [...new Map(rows.map(a => [a.id, a])).values()];
    const categories = rows => ACCOUNT_SECTIONS.map(section => ({ ...section,
        rows: rows.filter(a => accountGrouping(a).section === section.id),
        groups: section.groups.map(([id, label]) => ({ id, label, rows: rows.filter(a => accountGrouping(a).section === section.id && accountGrouping(a).subgroup === id) })).filter(g => g.rows.length),
    })).filter(s => s.rows.length);
    const open = unique.filter(a => a.account_status !== 'closed');
    return {
        active: categories(open.filter(a => !a.inventory_only)),
        inventory: categories(open.filter(a => a.inventory_only)),
        archive: categories(unique.filter(a => a.account_status === 'closed')),
    };
}

export function matchesSearch(a, query) {
    const text = [a.name, a.institution_manual, a.institution_name, a.holder_name,
        a.beneficiary_name, a.responsible_adult_name, a.mask, a.account_type?.label,
        accountGrouping(a).label].filter(Boolean).join(' ').toLocaleLowerCase();
    return text.includes(query.trim().toLocaleLowerCase());
}

export const filterGroup = a => accountGrouping(a).section === 'other' ? 'other' : a.account_type.group;
