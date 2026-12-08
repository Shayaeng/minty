# Accounts overview

The summary boxes stay above the account list. Their balances cover open accounts
whose balances are tracked, respecting CFA account/bank exclusions. Closed accounts
are in the archive and inventory-only accounts have their own section; neither adds
to the open-account summary. Currency totals are always separate.

Open accounts are grouped into Banking, Taxable investments, Retirement & other
tax-advantaged accounts, Credit cards & loans, and Other / unclassified. The shared
`public/account-types.js` catalog defines the sections and subgroups. Custodial
brokerages, retirement, 529s, Trump Accounts (530A), HSAs, credit cards, mortgages
and other loans have distinct subgroups. Unsupported/unknown subtypes stay in Other;
account nicknames never determine grouping. Deposit HSAs remain in Health savings.

Each category and subgroup uses a native `<details>` disclosure with a chevron,
account count and subtotals visible while collapsed. Click or use Tab then Enter /
Space to toggle. Expand all / Collapse all affect category sections and subgroups;
individual account details stay closed until requested. Empty sections are omitted.
Device-local collapse preferences persist across refreshes, navigation and person
filters, independently for Personal and Churning.

Compact rows show account name, institution, holder, type, balance/currency and last
updated date. Manual valuation dates remain separately labeled. Expanding a row shows
relationships, notes, status, bonus information and existing edit/link actions.
Unspecified holders are labeled explicitly; the household person is not substituted
as a legal holder. Closing or reopening an account in the bonus editor moves it
between the active list and archive immediately.

Search and category filters apply across active accounts, inventory and archive,
within the selected person and global purpose. Subtotals follow the visible accounts;
summary boxes retain the selected person's overall open-account totals. Excluded
accounts remain listed and counted, with their exclusion labeled, but their balances
do not enter subtotals. Unknown balances are labeled rather than assumed to be zero.
Debt sections display amounts owed; mixed sections show assets less debts. Archived
subtotals represent saved historical values, not current net worth. Expected bonuses
are never added to these balances.

This change adds lifecycle status to the existing purpose-scoped accounts response.
It requires no migration and does not alter saved balances, transactions, classifications,
relationships, or Plaid connections. Aggregation and partitioning live in
`public/account-inventory.js`; browser and unit tests cover the layout and totals.
