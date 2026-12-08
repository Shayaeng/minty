// Predicates run against the authorized account relation before pagination. Only
// bonus-authorized callers may use bonus information to select or explain rows.
export function reviewCriteria(bonuses: boolean, includeClosed: boolean) {
    const valuation = "CASE WHEN a.is_manual=1 THEN a.balance_as_of ELSE substr(a.updated_at,1,10) END";
    const criteria = [
        {code:'balance_unknown', message:'Current balance is unknown.', sql:'a.inventory_only=0 AND a.balance_current_cents IS NULL'},
        {code:'valuation_date_unknown', message:'Balance valuation date is unknown.', sql:`a.inventory_only=0 AND (${valuation} IS NULL OR julianday(${valuation}) IS NULL)`},
        {code:'valuation_stale', message:'Balance valuation is more than 90 days old.', sql:`a.inventory_only=0 AND ${valuation}<date('now','-90 days')`},
        {code:'inventory_not_checked', message:'Inventory account has no recorded last-checked date.', sql:'a.inventory_only=1 AND l.inventory_last_checked_date IS NULL'},
        {code:'inventory_review_unscheduled', message:'Inventory account has no next review date scheduled.', sql:'a.inventory_only=1 AND l.inventory_next_review_date IS NULL'},
        {code:'inventory_review_due', message:'Inventory account has reached its scheduled next review date.', sql:"a.inventory_only=1 AND l.inventory_next_review_date<=date('now')"},
    ];
    if (bonuses) criteria.push(
        {code:'bonus_requirement_overdue', message:'An incomplete bonus requirement is past its deadline.', sql:`EXISTS(SELECT 1 FROM account_bonus_offers o JOIN account_bonus_requirements r ON r.offer_id=o.id
            WHERE o.account_id=a.id AND r.completed_date IS NULL AND r.deadline<date('now'))`},
        {code:'bonus_payout_overdue', message:'An unpaid or partially paid bonus is past its expected payout date.', sql:`EXISTS(SELECT 1 FROM account_bonus_offers o WHERE o.account_id=a.id
            AND o.expected_payout_date<date('now') AND o.payment_complete=0
            AND (o.expected_cents IS NULL OR coalesce((SELECT sum(p.amount_cents) FROM account_bonus_payments p WHERE p.offer_id=o.id),0)<o.expected_cents))`},
    );
    if (includeClosed) criteria.push({code:'account_closed', message:'Account is closed; included because closed-account review was requested.', sql:"l.account_status='closed'"});
    return criteria;
}
