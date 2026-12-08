import {z} from 'zod';
const id=z.number().int().positive(),money=z.number().int().nullable(),text=z.string().nullable();
const account=z.object({id,name:text,currency:text,balance_cents:money,available_cents:money,
  balance_as_of:text,updated_at:z.string(),is_manual:z.number().int().min(0).max(1),inventory_only:z.number().int().min(0).max(1),
  balances_visible:z.number().int().min(0).max(1),account_status:z.enum(['open','closed']),
  mask:text,owner_id:z.string(),type:text,subtype:text,detailed_type:text,institution:text,
  holder_name:text,beneficiary_name:text,responsible_adult_name:text,opened_date:text,closed_date:text,
  inventory_last_checked_date:text,inventory_next_review_date:text,excluded:z.number().int().min(0).max(1)});
const reviewedAccount=account.extend({review_reasons:z.array(z.object({
  code:z.enum(['balance_unknown','valuation_date_unknown','valuation_stale','inventory_not_checked','inventory_review_unscheduled','inventory_review_due','bonus_requirement_overdue','bonus_payout_overdue','account_closed']),message:z.string(),
})).min(1)});
const requirement=z.object({id,offer_id:id,account_id:id.optional(),description:z.string(),deadline:text,completed_date:text});
const payment=z.object({id,offer_id:id,account_id:id.optional(),amount_cents:money,received_date:text});
const transaction=z.object({id,account_id:id,date:text,amount_cents:money,currency:text,name:text,merchant_name:text,category:text,pending:z.number().int().min(0).max(1)});
const offer=z.object({id,account_id:id,offer_name:text,currency:z.string(),expected_cents:money,expected_payout_date:text,
  offer_url:text,payment_complete:z.number().int().min(0).max(1),minimum_open_period:text,
  rule_trigger:z.enum(['unknown','opened','first_payment','last_payment','manual']),rule_value:z.number().int().nullable(),rule_unit:z.enum(['days','months']),
  trigger_date:text,rule_text:text,closure_override_date:text,closure_override_reason:text,opened_date:text,
  requirements:z.array(requirement).max(10),payments:z.array(payment).max(10),children_truncated:z.boolean(),closure_scope:z.literal('this_offer_only'),
  closure:z.object({label:z.string(),keep_open_until:text.optional(),known_keep_open_until:text.optional(),unknown_offers:z.number().int().optional(),keep_open_active:z.boolean().optional(),closure_date_reached:z.boolean().optional()})});
const common={purpose:z.enum(['personal','churning']),untrusted_text_fields:z.array(z.string())};
const page=(item:z.ZodType)=>z.object({...common,items:z.array(item).max(100),next_after:id.nullable()});
export const operationOutputs={
  list_accounts:page(account),get_account:page(account),list_accounts_needing_review:page(reviewedAccount),
  list_transactions:page(transaction),list_bonus_offers:page(offer),list_bonus_requirements:page(requirement),list_bonus_payments:page(payment),
  get_account_summary:z.object({...common,summary_basis:z.string(),
    balances:z.array(z.object({currency:text,account_count:z.number().int(),unknown_balances:z.number().int(),net_worth_cents:money,known_assets_cents:money,known_debts_cents:money})),
    categories:z.array(z.object({currency:text,category:z.string(),transaction_count:z.number().int(),amount_cents:money})),
  }),
};
