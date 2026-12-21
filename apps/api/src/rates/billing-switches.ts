/**
 * Customer, service and vendor switches that change weight and price, as rate
 * engine options for each side (sales = customer bill, purchase = vendor cost).
 * Pure: the caller passes the three settings objects.
 */
import { applies, swOn } from '../notifications/switch-map';
import { switchOn } from '../masters/party-settings';
import type { RateOptions, WeightRules } from './rate-engine';

export type SideRules = Pick<WeightRules, 'lineWise' | 'lineRounding' | 'noTotalRounding' | 'actualOnly' | 'volUp3'>;

export interface BillingSwitches {
  sale: SideRules;
  purchase: SideRules;
  saleRate: RateOptions;
  purchaseRate: RateOptions;
  /** false: no fuel surcharge on this customer's bill ("FSC applicable" off). */
  saleFsc: boolean;
}

const lineRounding = (one: boolean, half: boolean, none: boolean) => (none ? 0 : half ? 0.5 : one ? 1 : undefined);

export function billingSwitches(customer: unknown, service: unknown, vendor: unknown): BillingSwitches {
  const c = (k: string) => swOn(customer, k);
  const s = (k: string) => switchOn(service, k);
  const v = (k: string) => switchOn(vendor, k);
  const volUp3 = s('roundup_vol_wt_to_three_decimal');
  const sale: SideRules = {
    lineWise: s('chg_wt_per_item') || s('parcel_wise_discounted_ch_wt') || c('cust_parcel_wise_discounted_wt') || undefined,
    lineRounding: lineRounding(s('round_off_chg_wt'), s('half_round_off_chg_wt'), c('dont_round_line_item_wt')),
    noTotalRounding: c('dont_round_chargeable_wt_total') || undefined,
    actualOnly: c('calculate_billing_on_actual_weight') || undefined,
    volUp3: volUp3 || undefined,
  };
  const purchase: SideRules = {
    lineWise: s('chg_wt_per_item_pur') || s('parcel_wise_discounted_ch_wt_purchase') || undefined,
    lineRounding: lineRounding(s('round_off_chg_wt_pur'), s('half_round_off_chg_wt_pur'), false),
    volUp3: volUp3 || v('roundup_vol_wt_to_three_decimal') || undefined,
  };
  const freight = (avg: boolean): RateOptions['freight'] => (s('calculate_freight_parcel_wise') ? 'PARCEL' : avg ? 'AVERAGE' : 'TOTAL');
  return {
    sale,
    purchase,
    saleRate: { freight: freight(s('calculate_freight_avg_wt')), fscOnCharges: !c('disable_fsc_other_charge') },
    purchaseRate: { freight: freight(s('calculate_freight_avg_wt') || v('calculate_freight_avg_wt')) },
    saleFsc: applies(customer, 'is_fsc_apply'),
  };
}

/** True when a side's switches change the weights worked out without them. */
export const changesWeights = (r: SideRules) => Object.values(r).some((x) => x !== undefined);
