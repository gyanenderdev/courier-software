import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { CarriersService } from '../carriers/carriers.service';
import { Address, CarrierShipment } from '../carriers/types';
import { audit, diff } from '../common/audit';
import { D, money } from '../common/money';
import { customerExposure, invoiceOutstanding } from '../accounts/accounts.module';
import { billingSettings } from '../billing/billing';
import { nextNumber } from '../common/sequence';
import { Prisma } from '../generated/prisma/client';
import { settleShipment } from '../wallet/ledger';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService, WeightOverride } from '../rates/rates.module';
import { RateError } from '../rates/rate-engine';
import { EWAY_LIMIT, pickupSlot } from './validation';
import { csbFor, exportProblems, itemsTotal, valueNeedsConfirm } from './export-rules';
import { checkBookingRules, customerSection, switchOn } from '../masters/party-settings';
import { applySalesBilling, salesBaseFromQuote, SalesOverride } from '../rates/sales-billing';
import { CreateShipmentInput, CreateShipmentSchema, UpdateShipmentInput } from './shipments.schemas';
import { BookingExtra, Material, moveStock, priceMaterials } from './materials';
import { yymmdd } from '../common/scope';
import { RuleContext, RulesService } from '../masters/rules';

type Tx = Prisma.TransactionClient;
type PriceInput = {
  customerId: string; serviceId: string; destCountry: string; docType: string; actualWeight?: number; boxes: any[]; at: Date;
  consignerWeight?: number | null; addWeight?: number | null; weightOverride?: WeightOverride | null;
  rule?: Partial<RuleContext>;
};
/** Pieces = boxes incl. the box count of each row. */
export const piecesOf = (boxes: { count?: number }[]) => Math.max(boxes.reduce((n, b) => n + Math.max(1, b.count ?? 1), 0), 1);
const DEFAULT_AWB_PREFIX = process.env.AWB_PREFIX ?? 'CC';
const gstRate = () => Number(process.env.GST_RATE ?? 18);

/** Contract price + the user's manual sales billing -> the money fields of a Shipment. */
export function salesData(rateBreakup: any, fallback: { chargeableWeight: unknown; freight: unknown; fuelSurcharge: unknown }, override: SalesOverride | null | undefined) {
  const sale = rateBreakup?.sale;
  const base = sale
    ? salesBaseFromQuote(sale)
    : { chargeableWeight: D(fallback.chargeableWeight as any), freight: D(fallback.freight as any), fscPercent: D(fallback.freight as any).gt(0) ? D(fallback.fuelSurcharge as any).div(D(fallback.freight as any)).mul(100) : 0, charges: [] };
  let r;
  try {
    r = applySalesBilling(base, override, gstRate());
  } catch (e) {
    if (e instanceof RateError) throw new BadRequestException(e.message);
    throw e;
  }
  return {
    freight: r.freight,
    fuelSurcharge: r.fuelSurcharge,
    otherCharges: r.otherCharges,
    discount: r.discount,
    nonTaxableAmount: r.nonTaxableAmount,
    taxableAmount: r.taxableAmount,
    rateBreakup: JSON.parse(JSON.stringify({ ...(rateBreakup ?? {}), billing: r })),
  };
}

/** Fields hidden from users without awb.vendor:view. */
const VENDOR_FIELDS = ['purchaseAmount', 'forwardingNo', 'carrierStatus', 'carrierLogs', 'vendorWeight', 'vendorCharges', 'vendorCost', 'vendorCostSource', 'vendorCostAt'] as const;

/** Route and AWB choices the rule masters (rate modifier, TAT, mappings) can match on. */
function routeRule(shipper: { country?: string; city?: string; state?: string; pincode?: string } | undefined, consignee: { city?: string; state?: string } | undefined, x: { paymentMode?: string | null; insuranceBy?: string | null; dispatchType?: string | null; incoterm?: string | null; csbForm?: string | null; destHubId?: string | null }) {
  return {
    originCountry: shipper?.country ?? 'IN', originCity: shipper?.city ?? null, originState: shipper?.state ?? null, originPincode: shipper?.pincode ?? null,
    destCity: consignee?.city ?? null, destState: consignee?.state ?? null,
    paymentMode: x.paymentMode ?? null, insuranceBy: x.insuranceBy ?? null, dispatchType: x.dispatchType ?? null, incoterm: x.incoterm ?? null, csbForm: x.csbForm ?? null, destHubId: x.destHubId ?? null,
  };
}

type CsbCustomer = { iec: string | null; adCode: string | null; lutNo: string | null; lutValidTill: Date | null; gstin: string | null };
/** ITD booking "CSB V" block: IEC / GSTIN / LUT / AD code typed on the AWB take the place of the customer's. */
export function withCsbv<T extends CsbCustomer>(c: T, v?: BookingExtra['csbv'] | null): T {
  if (!v) return c;
  return {
    ...c,
    iec: v.iec ?? c.iec,
    gstin: v.gstin ?? c.gstin,
    adCode: v.bankAdCode ?? c.adCode,
    ...(v.lutNo ? { lutNo: v.lutNo, lutValidTill: v.lutTill ? new Date(`${v.lutTill}T00:00:00Z`) : null } : {}),
  };
}

@Injectable()
export class ShipmentsService {
  private readonly logger = new Logger(ShipmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: RatesService,
    private readonly carriers: CarriersService,
    private readonly rules: RulesService,
  ) {}

  nextAwbNo(tx: Tx, prefix = DEFAULT_AWB_PREFIX): Promise<string> {
    return nextNumber(tx, prefix, 8);
  }

  redact<T extends Record<string, any>>(shipment: T, user: AuthUser): T {
    if (hasPermission(user.permissions, 'awb.vendor:view')) return shipment;
    const copy: Record<string, any> = { ...shipment };
    for (const f of VENDOR_FIELDS) delete copy[f];
    if (copy.rateBreakup) copy.rateBreakup = { ...copy.rateBreakup, purchase: undefined };
    return copy as T;
  }

  /** Users tied to hubs only see their hubs' shipments. */
  hubScope(user: AuthUser): Prisma.ShipmentWhereInput {
    if (user.permissions.includes('*') || user.hubIds.length === 0) return {};
    return { OR: [{ hubId: { in: user.hubIds } }, { hubId: null }] };
  }

  private validateServiceRules(service: { maxPieces: number | null; maxWeightPerPiece: any; minWeightPerPiece: any; name: string }, pieces: number, boxes: { weight: number }[]) {
    if (service.maxPieces && pieces > service.maxPieces) throw new BadRequestException(`${service.name} allows max ${service.maxPieces} pieces`);
    for (const b of boxes) {
      if (service.maxWeightPerPiece && D(b.weight).gt(service.maxWeightPerPiece))
        throw new BadRequestException(`${service.name}: a box is over ${service.maxWeightPerPiece} kg`);
      if (service.minWeightPerPiece && D(b.weight).lt(service.minWeightPerPiece))
        throw new BadRequestException(`${service.name}: a box is under ${service.minWeightPerPiece} kg`);
    }
  }

  private async price(input: PriceInput, override?: SalesOverride | null) {
    const p = await this.contractPrice(input);
    return { ...p, data: { ...p.data, ...salesData(p.data.rateBreakup, p.data, override) } };
  }

  private async contractPrice(input: PriceInput) {
    const q = await this.rates.quoteService(input);
    if (!q.sale) throw new BadRequestException(q.error ?? 'No sale rate found');
    return {
      weights: q.weights,
      data: {
        actualWeight: q.weights.actualWeight,
        volumetricWeight: q.weights.volumetricWeight,
        chargeableWeight: q.weights.chargeableWeight,
        weightBasis: q.weights.basis ?? null,
        consignerWeight: input.consignerWeight ?? null,
        addWeight: input.addWeight ?? null,
        weightOverride: input.weightOverride ? (input.weightOverride as any) : Prisma.DbNull,
        freight: q.sale.freight,
        fuelSurcharge: q.sale.fuelSurcharge,
        otherCharges: q.sale.otherCharges,
        taxableAmount: q.sale.taxableAmount,
        purchaseAmount: q.purchase?.taxableAmount ?? null,
        costVendorId: q.vendorId ?? null,
        rateBreakup: JSON.parse(JSON.stringify({ sale: q.sale, purchase: q.purchase })),
      },
    };
  }

  /**
   * ITD booking header: company, salesman, pickup request / time, e-way bill,
   * extra forwarding numbers, destination pincode (ODA / not serviceable).
   * Returns the Shipment columns to save. `prev` is the AWB being edited.
   */
  private async header(input: Partial<CreateShipmentInput>, customer: { id: string; billingCompanyId: string | null }, user: AuthUser, consignee: { country: string; pincode?: string | null } | null, origin: string, declaredValue: number, prev?: { ewayBillNo: string | null; companyId: string | null; serviceId?: string }) {
    const data: Record<string, unknown> = {};
    const pick = ['exportType', 'csbForm', 'incoterm', 'exportReason', 'igstPaid', 'forwardingNo2', 'forwardingNo3', 'mawbNo', 'commercialInvoiceNo', 'commercialInvoiceDate', 'ewayBillNo', 'poNumber', 'projectCode', 'remarks', 'codAmount', 'insuredValue', 'alertEmails'] as const;
    for (const k of pick) if (input[k] !== undefined) data[k] = input[k];
    if (input.appointmentAt !== undefined) data.appointmentAt = input.appointmentAt;
    if (input.bookingExtra !== undefined) data.bookingExtra = stripNulls(input.bookingExtra);
    if (input.materials !== undefined) data.materials = priceMaterials(input.materials);
    if (input.bookingExtra) await this.checkExtraRefs(input.bookingExtra);
    // Codes from the simple masters (Master > Product / Dispatch type / Insurance by).
    for (const [k, type, label] of [['productCode', 'product', 'Product'], ['dispatchType', 'dispatch-type', 'Dispatch type'], ['insuranceBy', 'insurance-by', 'Insurance by']] as const) {
      const v = input[k];
      if (v === undefined) continue;
      if (!v) {
        data[k] = null;
        continue;
      }
      const code = v.toUpperCase();
      const rec = await this.prisma.masterRecord.findFirst({ where: { type, code, active: true } });
      if (!rec) throw new BadRequestException(`${label} ${code} is not in the ${label.toLowerCase()} master`);
      data[k] = code;
    }
    if ((input.forwardingNo2 || input.forwardingNo3 || input.mawbNo) && !hasPermission(user.permissions, 'awb.vendor:edit')) {
      throw new ForbiddenException('Forwarding / MAWB numbers need awb.vendor:edit');
    }
    if (input.companyId !== undefined || !prev) {
      const companyId = input.companyId ?? customer.billingCompanyId;
      if (companyId) {
        const c = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
        if (!c) throw new BadRequestException('Company not found');
      }
      data.companyId = companyId ?? null;
    }
    if (input.salesmanId) {
      const u = await this.prisma.user.findUnique({ where: { id: input.salesmanId }, select: { active: true, customerId: true } });
      if (!u || !u.active || u.customerId) throw new BadRequestException('Salesman not found');
      data.salesmanId = input.salesmanId;
    }
    if (input.pickupRequestId) {
      const p = await this.prisma.pickupRequest.findUnique({ where: { id: input.pickupRequestId }, select: { customerId: true, pickupDate: true } });
      if (!p || p.customerId !== customer.id) throw new BadRequestException('Pickup request is not for this customer');
      data.pickupRequestId = input.pickupRequestId;
      if (!input.pickupAt) data.pickupAt = pickupSlot(p.pickupDate).at;
    }
    if (input.pickupAt) data.pickupAt = pickupSlot(input.pickupAt).at;
    // GST rule: goods moving inside India worth Rs 50,000 or more need an e-way bill.
    const eway = input.ewayBillNo !== undefined ? input.ewayBillNo : prev?.ewayBillNo;
    if (consignee && origin === 'IN' && consignee.country === 'IN' && declaredValue >= EWAY_LIMIT && !eway && !(await this.ewayExempt(input.serviceId ?? prev?.serviceId))) {
      throw new BadRequestException(`E-way bill no. is needed for goods worth Rs ${EWAY_LIMIT.toLocaleString('en-IN')} or more inside India`);
    }
    if (consignee?.pincode) {
      const pin = await this.prisma.pincode.findUnique({ where: { country_pincode: { country: consignee.country, pincode: consignee.pincode.trim().toUpperCase() } } });
      if (pin && !pin.serviceable) throw new BadRequestException(`Pincode ${pin.pincode} is not serviceable`);
      data.isOda = !!pin?.oda;
    } else if (consignee) {
      data.isOda = false;
    }
    return data;
  }

  /** Saves the booking's shipper / consignee to the customer's address book when a code is given. */
  private async saveAddresses(customerId: string, input: CreateShipmentInput) {
    for (const [kind, code, a] of [['SHIPPER', input.saveShipperAs, input.shipper], ['CONSIGNEE', input.saveConsigneeAs, input.consignee]] as const) {
      if (!code) continue;
      const row = { name: a.name, company: a.company, phone: a.phone, email: a.email || null, line1: a.line1, line2: a.line2, city: a.city, state: a.state, pincode: a.pincode, country: a.country, taxId: a.taxId };
      await this.prisma.addressBook.upsert({
        where: { customerId_kind_code: { customerId, kind, code: code.toUpperCase() } },
        create: { customerId, kind, code: code.toUpperCase(), ...row, useCount: 1, lastUsedAt: new Date() },
        update: { ...row, useCount: { increment: 1 }, lastUsedAt: new Date(), active: true },
      });
    }
  }

  /** Hub / vendor / staff picked in the ITD booking extras must exist. */
  private async checkExtraRefs(x: BookingExtra) {
    const one = async (id: unknown, find: (id: string) => Promise<unknown>, label: string) => {
      if (typeof id === 'string' && id && !(await find(id))) throw new BadRequestException(`${label} not found`);
    };
    await one(x.destHubId, (id) => this.prisma.hub.findUnique({ where: { id }, select: { id: true } }), 'Destination hub');
    await one(x.coVendorId, (id) => this.prisma.vendor.findUnique({ where: { id }, select: { id: true } }), 'Co-vendor');
    await one(x.pickupBoyId, (id) => this.prisma.user.findFirst({ where: { id, customerId: null, active: true }, select: { id: true } }), 'Pickup boy');
  }

  /** Value confirm (ITD popup) and export checks; returns the declared value to save and the CSB form. */
  private exportChecks(input: { currency: string; declaredValue: number; items: { quantity: number; unitValue: number; description: string; hsCode?: string; igstAmount?: number }[]; confirmValue?: boolean; exportType?: string | null; csbForm?: string | null; igstPaid?: boolean | null; docType: string },
    origin: string, dest: string, pieces: number, customer: { iec: string | null; adCode: string | null; lutNo: string | null; lutValidTill: Date | null; gstin: string | null }, before?: { value: number; currency: string }) {
    const declared = input.declaredValue > 0 ? input.declaredValue : itemsTotal(input.items);
    const limit = valueNeedsConfirm(input.currency, declared);
    const unchanged = before && before.value === declared && before.currency === input.currency;
    if (limit !== null && !input.confirmValue && !unchanged) {
      throw new ConflictException({ statusCode: 409, code: 'CONFIRM_VALUE', message: `Declared value ${input.currency} ${declared} is above ${input.currency} ${limit}. Is the value right?` });
    }
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const problems = exportProblems({ originCountry: origin, destCountry: dest, docType: input.docType, exportType: input.exportType, csbForm: input.csbForm, pieces, igstPaid: !!input.igstPaid, items: input.items, customer, today });
    if (problems.length) throw new BadRequestException(problems.join('. '));
    const exporting = origin === 'IN' && dest !== 'IN';
    const csbForm = input.csbForm ?? (exporting && input.exportType ? csbFor(input.exportType, input.docType, !!customer.iec) : undefined);
    return { declared, csbForm };
  }

  /** A product from the product master decides document / non-document (before pricing and export checks). */
  private async productFormat(input: { productCode?: string; docType?: 'DOX' | 'NDOX' }) {
    if (!input.productCode) return;
    const rec = await this.prisma.masterRecord.findFirst({ where: { type: 'product', code: input.productCode.toUpperCase(), active: true } });
    const format = (rec?.data as any)?.format;
    if (format === 'DOX' || format === 'NDOX') input.docType = format;
  }

  /** An accepted spot rate (ITD Spot Rate Requests) becomes the AWB's sales billing. */
  private async spotRate(requestNo: string, customerId: string, serviceId: string, destCountry: string) {
    const r = await this.prisma.spotRateRequest.findUnique({ where: { requestNo: requestNo.trim().toUpperCase() } });
    if (!r || r.customerId !== customerId) throw new BadRequestException(`Spot rate ${requestNo} not found for this customer`);
    if (r.status !== 'ACCEPTED') throw new BadRequestException(`Spot rate ${r.requestNo} is ${r.status.toLowerCase()}; only an accepted quote can be used`);
    if (r.validTill && r.validTill < new Date()) throw new BadRequestException(`Spot rate ${r.requestNo} expired on ${r.validTill.toISOString().slice(0, 10)}`);
    if (r.serviceId && r.serviceId !== serviceId) throw new BadRequestException(`Spot rate ${r.requestNo} was quoted for another service`);
    if (r.destCountry !== destCountry) throw new BadRequestException(`Spot rate ${r.requestNo} was quoted for ${r.destCountry}`);
    const other = Number(r.otherCharges ?? 0);
    const override: SalesOverride = {
      freightPerKg: Number(r.freightPerKg ?? 0), fscPercent: Number(r.fscPercent ?? 0),
      charges: other > 0 ? [{ code: 'SPOT', name: `Spot rate ${r.requestNo} other charges`, amount: other, applyFsc: false, taxable: true }] : [],
    };
    return { id: r.id, requestNo: r.requestNo, override };
  }

  async create(input: CreateShipmentInput, user: AuthUser) {
    await this.productFormat(input);
    const [customer, service] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: input.customerId } }),
      this.prisma.service.findUnique({ where: { id: input.serviceId }, include: { vendor: true } }),
    ]);
    if (!customer || !customer.active) throw new BadRequestException('Customer not found or inactive');
    if (!service || !service.active) throw new BadRequestException('Service not found or inactive');
    if (user.customerId && user.customerId !== customer.id) throw new ForbiddenException();
    if (user.serviceModes?.length && !user.serviceModes.includes(service.mode)) throw new ForbiddenException(`You can only book ${user.serviceModes.join(' / ')} services`);
    if (input.hubId && user.hubIds.length && !user.permissions.includes('*') && !user.hubIds.includes(input.hubId)) {
      throw new ForbiddenException('You are not assigned to this hub');
    }

    const pieces = input.pieces ?? piecesOf(input.boxes);
    const exp = this.exportChecks({ ...input, igstPaid: input.igstPaid || input.bookingExtra?.csbv?.bondUt === 'IGST_PAID' }, input.shipper.country, input.consignee.country, pieces, withCsbv(customer, input.bookingExtra?.csbv));
    const bx = input.bookingExtra as BookingExtra | undefined;
    const raisePickup = !!bx?.pickupRequest && !input.pickupRequestId;
    const pickupHubId = input.hubId ?? customer.originHubId;
    if (raisePickup && !pickupHubId) throw new BadRequestException('Pick the origin hub to raise a pickup request');
    if (input.weightOverride && !hasPermission(user.permissions, 'awb.weight:manual')) throw new ForbiddenException('Typing weights by hand needs awb.weight:manual');
    this.validateServiceRules(service, pieces, input.boxes);
    const bookingDate = input.bookingDate ?? new Date();
    const header = await this.header(input, customer, user, input.consignee, input.shipper.country, input.declaredValue);
    let salesOverride: SalesOverride | null = input.salesBilling ?? null;
    if (salesOverride && !hasPermission(user.permissions, 'awb.sales:edit')) throw new ForbiddenException('Changing sales billing needs awb.sales:edit');
    const spot = input.spotRequestNo ? await this.spotRate(input.spotRequestNo, customer.id, service.id, input.consignee.country) : null;
    if (spot) salesOverride = spot.override;
    const routeCtx = routeRule(input.shipper, input.consignee, {
      paymentMode: input.paymentMode, insuranceBy: input.insuranceBy, dispatchType: input.dispatchType, incoterm: input.incoterm, csbForm: exp.csbForm ?? input.csbForm, destHubId: (input.bookingExtra as BookingExtra | undefined)?.destHubId ?? null,
    });
    const priced = await this.price({
      customerId: customer.id,
      serviceId: service.id,
      destCountry: input.consignee.country,
      docType: input.docType,
      actualWeight: input.actualWeight,
      boxes: input.boxes,
      at: bookingDate,
      consignerWeight: input.consignerWeight,
      addWeight: input.addWeight,
      weightOverride: input.weightOverride,
      rule: {
        productCode: input.productCode, originHubId: input.hubId ?? null, destPincode: input.consignee.pincode ?? null, destOda: !!header.isOda,
        declaredValue: input.declaredValue, contents: input.contents ?? null, pieces, ...routeCtx,
      },
    }, salesOverride);
    const ruleCtx: RuleContext = {
      at: bookingDate, customerId: customer.id, serviceId: service.id, vendorId: priced.data.costVendorId ?? service.vendorId, productCode: input.productCode,
      originHubId: input.hubId ?? null, destCountry: input.consignee.country, destPincode: input.consignee.pincode ?? null, destOda: !!header.isOda, pieces,
      actualWeight: Number(priced.data.actualWeight), chargeableWeight: Number(priced.data.chargeableWeight), declaredValue: input.declaredValue, contents: input.contents ?? null, docType: input.docType,
      volumetricWeight: Number(priced.data.volumetricWeight), ...routeCtx,
    };
    await this.rules.checkServiceMapping(ruleCtx);
    await this.rules.checkRouteSwitches(ruleCtx, service, input.codAmount);
    checkBookingRules(customer, service, {
      referenceNo: input.referenceNo, contents: input.contents, docType: input.docType, declaredValue: exp.declared,
      pieces, actualWeight: Number(priced.data.actualWeight), chargeableWeight: Number(priced.data.chargeableWeight), consigneeLine1: input.consignee.line1,
      volumetricWeight: Number(priced.data.volumetricWeight), boxes: input.boxes, volumetricDivisor: service.volumetricDivisor,
      poNumber: input.poNumber, consigneeState: input.consignee.state, items: input.items, csbForm: exp.csbForm ?? input.csbForm,
    });
    // Salesman 1 of the customer is the AWB's salesman unless one was picked.
    if (!header.salesmanId && customer.salesmanId) header.salesmanId = customer.salesmanId;
    const tat = await this.rules.expectedDelivery(ruleCtx);

    // Prepaid customers: a normal (credit) booking is paid from the wallet.
    const paymentMode = customer.walletEnabled && input.paymentMode === 'CREDIT' ? 'WALLET' : input.paymentMode;
    if (paymentMode === 'WALLET' && !customer.walletEnabled) throw new BadRequestException(`Wallet is not switched on for ${customer.code}`);
    const holdReason = await this.checkLimits(customer, paymentMode, priced.data.taxableAmount, user, priced.data.nonTaxableAmount, input.confirmOverLimit);

    const shipment = await this.prisma.$transaction(async (tx) => {
      // ITD customer "AWB no. auto generate" with its own prefix
      const opts = customerSection(customer.settings, 'options');
      const awbNo = input.awbNo?.toUpperCase() ?? (await this.nextAwbNo(tx, switchOn(customer.settings, 'is_awb_auto_generate') && opts.awbNoPrefix ? opts.awbNoPrefix : undefined));
      if (input.awbNo && (await tx.shipment.findUnique({ where: { awbNo } }))) {
        throw new BadRequestException(`AWB ${awbNo} already exists`);
      }
      const created = await tx.shipment.create({
        data: {
          awbNo,
          // ITD service switch: the AWB no. is also the forwarding no. (own network services)
          ...(switchOn(service.settings, 'copy_awb_on_forwording_no_awb_entry') ? { forwardingNo: awbNo } : {}),
          bookingDate,
          customerId: customer.id,
          serviceId: service.id,
          hubId: input.hubId,
          docType: input.docType,
          referenceNo: input.referenceNo,
          shipper: input.shipper,
          consignee: input.consignee,
          originCountry: input.shipper.country,
          destCountry: input.consignee.country,
          destCity: input.consignee.city,
          destPincode: input.consignee.pincode,
          pieces,
          declaredValue: exp.declared,
          currency: input.currency,
          contents: input.contents,
          csbForm: exp.csbForm,
          paymentMode,
          createdById: user.id,
          ...header,
          ...(salesOverride ? { salesOverride: salesOverride as any, salesEditedAt: new Date(), salesEditedById: user.id } : {}),
          ...(holdReason ? { onHold: true, holdReason, heldAt: new Date() } : {}),
          ...priced.data,
          expectedDeliveryAt: tat?.at ?? null,
          tatDays: tat?.days ?? null,
          boxes: { create: input.boxes },
          items: { create: input.items },
          events: {
            create: { code: 'BOOKED', description: 'Shipment booked', eventAt: bookingDate, source: 'SYSTEM', createdById: user.id },
          },
        },
      });
      if (header.materials) {
        const lines = await moveStock(tx, customer.id, header.materials as Material[], -1);
        await tx.shipment.update({ where: { id: created.id }, data: { materials: lines as any } });
      }
      if (paymentMode === 'WALLET') await settleShipment(tx, created.id, user.id, hasPermission(user.permissions, 'accounts:credit_override'));
      if (raisePickup) {
        // ITD "Pick up request: yes" raises a pickup for this AWB (pickup modal address, else the shipper)
        const pk = input.bookingExtra?.pickup ?? {};
        const from = pk.fromType === 'PICKUP_ADDRESS' && input.bookingExtra?.pickupAddress ? input.bookingExtra.pickupAddress : pk.line1 ? pk : input.shipper;
        const extra = input.bookingExtra as BookingExtra;
        const when = pk.date ?? extra.pickupDate;
        const pickup = await tx.pickupRequest.create({
          data: {
            pickupNo: await nextNumber(tx, `PU${yymmdd()}`, 4),
            customerId: customer.id, hubId: pickupHubId!, createdById: user.id,
            contactName: (from as any).name || input.shipper.name, phone: (from as any).phone || input.shipper.phone,
            address: { line1: (from as any).line1 ?? input.shipper.line1, line2: [(from as any).line2, (from as any).line3].filter(Boolean).join(', ') || undefined, city: (from as any).city ?? input.shipper.city, state: (from as any).state, pincode: (from as any).pincode },
            pickupDate: when ? new Date(`${when}T${extra.pickupTime ?? '10:00'}:00+05:30`) : bookingDate,
            timeSlot: pk.slot, remarks: pk.remarks, pieces, weight: priced.data.actualWeight as any,
            tokenNo: extra.tokenNo, poNumber: input.poNumber, estimateNo: extra.estimateNo, serviceCode: service.code,
          },
        });
        await tx.shipment.update({ where: { id: created.id }, data: { pickupRequestId: pickup.id } });
      }
      return created;
    });
    await audit(this.prisma, user.id, 'shipment', shipment.id, 'create', spot ? { spotRequestNo: spot.requestNo } : undefined);
    if (spot) await this.prisma.spotRateRequest.update({ where: { id: spot.id }, data: { status: 'USED', shipmentId: shipment.id } });
    await this.saveAddresses(customer.id, input);

    let carrierError: string | undefined;
    if (input.bookWithCarrier ?? service.autoBook) {
      try {
        await this.bookWithCarrier(shipment.id, user);
      } catch (e) {
        carrierError = (e as Error).message;
        this.logger.warn(`Carrier booking failed for ${shipment.awbNo}: ${carrierError}`);
      }
    }
    const full = await this.get(shipment.id, user);
    return carrierError ? { ...full, carrierError } : full;
  }

  /**
   * ITD "Clone": a new AWB with the same customer, service, addresses, boxes,
   * items and export details. Numbers that belong to one shipment only
   * (forwarding, MAWB, e-way bill, commercial invoice) are not copied, the
   * price is worked out again from today's contract, and the reason is kept
   * on both AWBs' history.
   */
  async clone(id: string, opts: { reason: string; copyBoxes?: boolean; confirmOverLimit?: boolean }, user: AuthUser) {
    const src = await this.prisma.shipment.findFirst({ where: { AND: [{ id }, this.hubScope(user)] }, include: { boxes: true, items: true } });
    if (!src || (user.customerId && src.customerId !== user.customerId)) throw new NotFoundException('Shipment not found');
    const n = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));
    const str = (v: string | null) => v ?? undefined;
    const copyBoxes = opts.copyBoxes ?? true;
    const parsed = CreateShipmentSchema.safeParse({
      customerId: src.customerId,
      serviceId: src.serviceId,
      hubId: str(src.hubId),
      docType: src.docType,
      referenceNo: str(src.referenceNo),
      shipper: stripNulls(src.shipper),
      consignee: stripNulls(src.consignee),
      pieces: copyBoxes ? src.pieces : undefined,
      // boxes carry the weight; without them the clone keeps the original actual weight
      actualWeight: copyBoxes && src.boxes.length ? undefined : n(src.actualWeight),
      consignerWeight: n(src.consignerWeight),
      addWeight: n(src.addWeight),
      boxes: copyBoxes ? src.boxes.map((b) => ({ length: n(b.length), breadth: n(b.breadth), height: n(b.height), weight: n(b.weight), count: b.count ?? 1 })) : [],
      items: src.items.map((i) => stripNulls({ description: i.description, hsCode: i.hsCode, quantity: i.quantity, unitValue: n(i.unitValue), unit: i.unit, weight: n(i.weight), countryOfOrigin: i.countryOfOrigin, igstRate: n(i.igstRate), igstAmount: n(i.igstAmount) })),
      declaredValue: n(src.declaredValue),
      currency: src.currency,
      contents: str(src.contents),
      paymentMode: src.paymentMode,
      exportType: str(src.exportType),
      csbForm: str(src.csbForm),
      incoterm: str(src.incoterm),
      exportReason: str(src.exportReason),
      igstPaid: src.igstPaid ?? undefined,
      confirmValue: true, // the value was already confirmed on the original
      companyId: str(src.companyId),
      salesmanId: str(src.salesmanId),
      poNumber: str(src.poNumber),
      projectCode: str(src.projectCode),
      productCode: str(src.productCode),
      dispatchType: str(src.dispatchType),
      insuranceBy: str(src.insuranceBy),
      remarks: str(src.remarks),
      codAmount: n(src.codAmount),
      insuredValue: n(src.insuredValue),
      alertEmails: str(src.alertEmails),
      confirmOverLimit: opts.confirmOverLimit,
      bookWithCarrier: false,
    });
    if (!parsed.success) throw new BadRequestException(`This AWB cannot be cloned as it is: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    const input = parsed.data;
    const created: any = await this.create(input, user);
    await this.prisma.shipment.update({ where: { id: created.id }, data: { clonedFromId: src.id, cloneReason: opts.reason } });
    await audit(this.prisma, user.id, 'shipment', src.id, 'clone', { reason: opts.reason, newAwbNo: created.awbNo });
    await audit(this.prisma, user.id, 'shipment', created.id, 'cloned_from', { reason: opts.reason, fromAwbNo: src.awbNo });
    return { ...created, clonedFromId: src.id, cloneReason: opts.reason };
  }

  /** Service / vendor switch "Do not check e-way bill validations". */
  private async ewayExempt(serviceId: string | undefined | null) {
    if (!serviceId) return false;
    const sv = await this.prisma.service.findUnique({ where: { id: serviceId }, select: { settings: true, vendor: { select: { settings: true } } } });
    return !!sv && (switchOn(sv.settings, 'do_not_check_eway_bill_validations') || switchOn(sv.vendor.settings, 'do_not_check_eway_bill_validations'));
  }

  /**
   * Credit limit (CREDIT bookings; 0 = no limit) and aging limit (oldest unpaid
   * invoice). Crossing either blocks the booking, or books it on hold when the
   * customer is set to HOLD. Users with accounts:credit_override are not stopped.
   * Returns the hold reason, if any.
   */
  private async checkLimits(customer: { id: string; code: string; creditLimit: unknown; settings: unknown }, paymentMode: string, taxable: unknown, user: AuthUser, nonTaxable: unknown = 0, confirmed = false): Promise<string | null> {
    if (hasPermission(user.permissions, 'accounts:credit_override')) return null;
    const cfg = billingSettings(customer.settings);
    const problems: string[] = [];
    const limit = D(customer.creditLimit as any);
    if (paymentMode === 'CREDIT' && limit.gt(0)) {
      const { exposure } = await customerExposure(this.prisma, customer.id);
      const after = exposure.add(D(taxable as any).mul(1 + gstRate() / 100)).add(D(nonTaxable as any));
      if (after.gt(limit)) problems.push(`Credit limit crossed for ${customer.code}: limit ${money(limit)}, outstanding + unbilled after this booking ${money(after)}`);
    }
    if (cfg.agingLimitDays > 0 && paymentMode !== 'WALLET') {
      const open = (await invoiceOutstanding(this.prisma, { customerId: customer.id })).filter((i) => i.outstanding.gt(0));
      const oldest = open.reduce<Date | null>((m, i) => (!m || i.invoiceDate < m ? i.invoiceDate : m), null);
      const age = oldest ? Math.floor((Date.now() - oldest.getTime()) / 86_400_000) : 0;
      if (oldest && age > cfg.agingLimitDays) problems.push(`Unpaid invoice ${age} days old for ${customer.code} (limit ${cfg.agingLimitDays} days)`);
    }
    if (!problems.length) return null;
    // Customer switches win over the billing setting: block > admin hold > allow.
    const st = customer.settings;
    const action = switchOn(st, 'dont_allow_booking_if_credit_limit_breached_cust') ? 'BLOCK'
      : switchOn(st, 'auto_admin_hold_on_credit_limit_breach') ? 'HOLD'
      : switchOn(st, 'add_docket_credit_breached') ? 'ALLOW'
      : cfg.limitAction;
    if (action === 'ALLOW') return null;
    if (action === 'HOLD') return problems.join('; ');
    // "Ask": the booking form shows the problem and books only when the user confirms.
    if (action === 'CONFIRM') {
      if (confirmed) return null;
      throw new ConflictException({ statusCode: 409, code: 'CONFIRM_OVER_LIMIT', message: `${problems.join('; ')}. Book anyway?` });
    }
    throw new BadRequestException(`${problems.join('; ')}. Ask accounts to collect payment or raise the limit.`);
  }

  /** Office hold: the AWB is not bagged, put on a DRS, booked with the carrier or invoiced until released. */
  async hold(id: string, on: boolean, reason: string | undefined, user: AuthUser) {
    const found = await this.get(id, user);
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: found.id } });
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    if (on && s.onHold) throw new BadRequestException(`Already on hold: ${s.holdReason ?? ''}`);
    if (!on && !s.onHold) throw new BadRequestException('Not on hold');
    if (on && s.invoiceId) throw new BadRequestException('Already invoiced; cancel the invoice first');
    if (!on && !hasPermission(user.permissions, 'customers:update')) {
      const c = await this.prisma.customer.findUnique({ where: { id: s.customerId }, select: { code: true, settings: true } });
      if (c && switchOn(c.settings, 'do_not_allow_unhold')) throw new BadRequestException(`Hold on ${c.code} AWBs can only be released by an admin`);
    }
    await this.prisma.shipment.update({
      where: { id: s.id },
      data: on
        ? { onHold: true, holdReason: reason, heldAt: new Date(), heldById: user.id, events: { create: { code: 'HOLD', description: `Held by office: ${reason}`, eventAt: new Date(), source: 'MANUAL', createdById: user.id } } }
        : { onHold: false, events: { create: { code: 'RELEASED', description: `Hold released${reason ? `: ${reason}` : ''}`, eventAt: new Date(), source: 'MANUAL', createdById: user.id } } },
    });
    await audit(this.prisma, user.id, 'shipment', s.id, on ? 'hold' : 'unhold', { reason, previousReason: s.holdReason });
    return this.get(s.id, user);
  }

  /**
   * Sales billing tab: manual freight / FSC / charges / discount / reverse total.
   * `null` puts the AWB back on the contract price. Kept on the AWB and applied
   * again when weight or service changes; the wallet is re-settled.
   */
  async setSalesBilling(id: string, override: SalesOverride | null, user: AuthUser) {
    const found = await this.get(id, user);
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: found.id } });
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    if (s.invoiceId) throw new BadRequestException('Shipment is already invoiced. Cancel the invoice (or raise a credit / debit note) to change the amount.');
    const data = salesData(s.rateBreakup, s, override);
    await this.prisma.$transaction(async (tx) => {
      await tx.shipment.update({
        where: { id: s.id },
        data: { ...data, salesOverride: override ? (override as any) : Prisma.DbNull, salesEditedAt: override ? new Date() : null, salesEditedById: override ? user.id : null },
      });
      await settleShipment(tx, s.id, user.id, hasPermission(user.permissions, 'accounts:credit_override'));
    });
    await audit(this.prisma, user.id, 'shipment', s.id, 'sales_billing', { before: { freight: s.freight, taxableAmount: s.taxableAmount, override: s.salesOverride }, after: { freight: data.freight, taxableAmount: data.taxableAmount, override } });
    return this.get(s.id, user);
  }

  /** Everything that happened to an AWB: tracking events and the office audit trail, newest first. */
  async history(id: string, user: AuthUser) {
    const s = await this.get(id, user);
    const logs = await this.prisma.auditLog.findMany({ where: { entity: 'shipment', entityId: s.id }, orderBy: { createdAt: 'desc' } });
    const ids = [...new Set([...logs.map((l) => l.userId), ...(s.events as { createdById?: string | null }[]).map((e) => e.createdById)].filter(Boolean) as string[])];
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const rows = [
      ...logs.map((l) => ({ at: l.createdAt, kind: 'change' as const, action: l.action, by: l.userId ? users.get(l.userId) ?? '' : 'System', detail: l.data })),
      ...(s.events as { eventAt: Date; code: string; description: string; location?: string | null; source: string; createdById?: string | null }[]).map((e) => ({
        at: e.eventAt, kind: 'tracking' as const, action: e.code, by: e.createdById ? users.get(e.createdById) ?? '' : e.source === 'CARRIER' ? 'Carrier' : 'System', detail: { description: e.description, location: e.location },
      })),
    ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return { awbNo: s.awbNo, rows };
  }

  async get(idOrAwb: string, user: AuthUser) {
    const s = await this.prisma.shipment.findFirst({
      where: { AND: [{ OR: [{ id: idOrAwb }, { awbNo: idOrAwb.toUpperCase() }] }, this.hubScope(user)] },
      include: {
        customer: { select: { id: true, code: true, name: true, settings: true } },
        service: { include: { vendor: { select: { id: true, code: true, name: true, carrierCode: true } } } },
        hub: true,
        boxes: true,
        items: true,
        events: { orderBy: { eventAt: 'desc' } },
        bag: { select: { id: true, bagNo: true, manifest: { select: { id: true, manifestNo: true } } } },
        invoice: { select: { id: true, invoiceNo: true } },
        carrierLogs: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
      omit: { labelData: true },
    });
    if (!s) throw new NotFoundException('Shipment not found');
    if (user.customerId && s.customerId !== user.customerId) throw new NotFoundException('Shipment not found');
    const { settings, ...customer } = s.customer;
    const out: Record<string, any> = { ...this.redact({ ...s, customer }, user), manualPdfEmail: !user.customerId && switchOn(settings, 'manual_docket_pdf_email'),
      // customer switches for the AWB page
      editAwbNo: !user.customerId && switchOn(settings, 'enable_edited_awb_no') && !s.carrierStatus && !s.invoiceId && !s.bagId,
      hideLabelPrint: switchOn(settings, 'hide_label_print_in_awb_entry') && !switchOn(settings, 'ignore_all_setting_and_allow_cust_to_print_label') };
    if (!hasPermission(user.permissions, 'awb.vendor:view')) {
      out.service = { id: s.service.id, code: s.service.code, name: s.service.name };
    }
    return out;
  }

  private async assertEditable(s: { id: string; invoiceId: string | null; bagId: string | null; status: string }, user: AuthUser) {
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    // A split AWB counts as bagged as soon as any of its parts is in a bag.
    const partBagged = !s.bagId && (await this.prisma.shipmentPart.count({ where: { shipmentId: s.id, bagId: { not: null } } })) > 0;
    if (s.invoiceId) {
      const inv = await this.prisma.invoice.findUnique({ where: { id: s.invoiceId }, select: { invoiceNo: true, locked: true } });
      if (inv?.locked) throw new ForbiddenException(`Invoice ${inv.invoiceNo} is locked. Unlock the invoice to edit this AWB.`);
    }
    if ((s.invoiceId || s.bagId || partBagged) && !hasPermission(user.permissions, 'awb:unlock')) {
      throw new ForbiddenException('Shipment is invoiced or bagged. Needs awb:unlock permission to edit.');
    }
  }

  async update(id: string, input: UpdateShipmentInput, user: AuthUser) {
    await this.productFormat(input);
    const s = await this.prisma.shipment.findUnique({ where: { id }, include: { boxes: true, items: true } });
    if (!s) throw new NotFoundException();
    await this.assertEditable(s, user);
    const weightChange = !!input.boxes || input.actualWeight !== undefined || input.consignerWeight !== undefined || input.addWeight !== undefined || input.weightOverride !== undefined;
    if (input.weightOverride && !hasPermission(user.permissions, 'awb.weight:manual')) throw new ForbiddenException('Typing weights by hand needs awb.weight:manual');
    if (weightChange && (await this.prisma.shipmentPart.count({ where: { shipmentId: s.id } }))) {
      throw new BadRequestException('This AWB is split into parts. Remove the split before changing pieces or weight.');
    }
    if (s.invoiceId && (weightChange || input.serviceId || input.consignee)) {
      throw new BadRequestException('Shipment is already invoiced. Cancel the invoice before changing weight, service or destination.');
    }
    if (input.serviceId && input.serviceId !== s.serviceId && !hasPermission(user.permissions, 'awb.vendor:edit')) {
      throw new ForbiddenException('Changing service needs awb.vendor:edit');
    }
    if (s.inScannedAt && weightChange && !hasPermission(user.permissions, 'awb.weight:edit_after_inscan')) {
      throw new ForbiddenException('Weight can not be changed after in-scan');
    }

    let awbNo: string | undefined;
    if (input.awbNo && input.awbNo !== s.awbNo) {
      const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: s.customerId }, select: { code: true, settings: true } });
      if (!switchOn(c.settings, 'enable_edited_awb_no')) throw new BadRequestException(`AWB no. cannot be changed for ${c.code} (switch "Enable edited AWB no." is off)`);
      if (s.carrierStatus || s.labelData || s.invoiceId || s.bagId) throw new BadRequestException('AWB no. cannot be changed once it is booked with the carrier, bagged or invoiced');
      if (await this.prisma.shipment.count({ where: { awbNo: input.awbNo } })) throw new BadRequestException(`AWB no. ${input.awbNo} is already used`);
      awbNo = input.awbNo;
    }
    const serviceId = input.serviceId ?? s.serviceId;
    const consignee = (input.consignee ?? s.consignee) as unknown as Address;
    const boxes = input.boxes ?? s.boxes.map((b) => ({ length: b.length.toNumber(), breadth: b.breadth.toNumber(), height: b.height.toNumber(), weight: b.weight.toNumber(), count: b.count }));
    const service = await this.prisma.service.findUniqueOrThrow({ where: { id: serviceId } });
    const pieces = input.pieces ?? (input.boxes ? piecesOf(input.boxes) : s.pieces);
    this.validateServiceRules(service, pieces, boxes);

    const priced = await this.price({
      customerId: s.customerId,
      serviceId,
      destCountry: consignee.country,
      docType: input.docType ?? s.docType,
      actualWeight: input.actualWeight ?? (input.boxes ? undefined : s.inScanWeight?.toNumber() ?? s.actualWeight.toNumber()),
      boxes,
      at: s.bookingDate,
      consignerWeight: input.consignerWeight !== undefined ? input.consignerWeight : s.consignerWeight?.toNumber() ?? null,
      addWeight: input.addWeight !== undefined ? input.addWeight : s.addWeight?.toNumber() ?? null,
      weightOverride: input.weightOverride !== undefined ? input.weightOverride : (s.weightOverride as WeightOverride | null),
      rule: {
        productCode: input.productCode ?? s.productCode, originHubId: s.hubId, destPincode: consignee.pincode ?? null, destOda: s.isOda,
        declaredValue: input.declaredValue ?? Number(s.declaredValue), contents: input.contents ?? s.contents, pieces,
        ...routeRule((input.shipper ?? s.shipper) as unknown as Address, consignee, {
          paymentMode: input.paymentMode ?? s.paymentMode, insuranceBy: input.insuranceBy ?? s.insuranceBy, dispatchType: input.dispatchType ?? s.dispatchType,
          incoterm: input.incoterm ?? s.incoterm, csbForm: input.csbForm ?? s.csbForm,
          destHubId: ((input.bookingExtra ?? s.bookingExtra) as BookingExtra | null)?.destHubId ?? null,
        }),
      },
    }, s.salesOverride as SalesOverride | null);

    const cust = await this.prisma.customer.findUniqueOrThrow({ where: { id: s.customerId }, select: { id: true, billingCompanyId: true, iec: true, adCode: true, lutNo: true, lutValidTill: true, gstin: true } });
    let exp: { declared: number; csbForm?: string } | null = null;
    if (input.items || input.declaredValue !== undefined || input.currency || input.exportType || input.csbForm || input.igstPaid !== undefined || input.consignee || input.boxes || input.pieces) {
      const items = input.items ?? (await this.prisma.shipmentItem.findMany({ where: { shipmentId: id } })).map((i) => ({ description: i.description, hsCode: i.hsCode ?? undefined, quantity: i.quantity, unitValue: Number(i.unitValue), igstAmount: i.igstAmount === null ? undefined : Number(i.igstAmount) }));
      exp = this.exportChecks(
        {
          currency: input.currency ?? s.currency, declaredValue: input.declaredValue ?? Number(s.declaredValue), items, confirmValue: input.confirmValue,
          exportType: input.exportType ?? s.exportType, csbForm: input.csbForm ?? s.csbForm, igstPaid: input.igstPaid ?? s.igstPaid, docType: input.docType ?? s.docType,
        },
        input.shipper?.country ?? s.originCountry, consignee.country, pieces, withCsbv(cust, (input.bookingExtra ?? (s.bookingExtra as BookingExtra | null))?.csbv),
        { value: Number(s.declaredValue), currency: s.currency }, // a value already confirmed at booking is not asked again
      );
    }
    const header = await this.header(input as Partial<CreateShipmentInput>, cust, user, input.consignee || input.declaredValue !== undefined || input.ewayBillNo !== undefined ? consignee : null, (input.shipper?.country ?? s.originCountry), input.declaredValue ?? Number(s.declaredValue), s);

    // ITD recomputes the expected delivery date when the route changes (service, destination, hub or product).
    let expectedDeliveryAt: Date | null | undefined;
    let tatDays: number | null | undefined;
    if (input.serviceId || input.consignee || input.hubId || input.productCode) {
      const tat = await this.rules.expectedDelivery({
        at: s.bookingDate, customerId: s.customerId, serviceId, vendorId: priced.data.costVendorId ?? service.vendorId, productCode: input.productCode ?? s.productCode,
        originHubId: input.hubId ?? s.hubId, destHubId: ((input.bookingExtra ?? s.bookingExtra) as BookingExtra | null)?.destHubId ?? null, destCountry: consignee.country, destPincode: consignee.pincode ?? null, destOda: s.isOda, pieces,
        actualWeight: Number(priced.data.actualWeight), chargeableWeight: Number(priced.data.chargeableWeight), declaredValue: input.declaredValue ?? Number(s.declaredValue), contents: input.contents ?? s.contents, docType: input.docType ?? s.docType,
      });
      expectedDeliveryAt = tat?.at ?? null;
      tatDays = tat?.days ?? null;
    }
    if (input.paymentMode === 'WALLET' && s.paymentMode !== 'WALLET') {
      const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: s.customerId }, select: { code: true, walletEnabled: true } });
      if (!c.walletEnabled) throw new BadRequestException(`Wallet is not switched on for ${c.code}`);
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      if (input.boxes) await tx.shipmentBox.deleteMany({ where: { shipmentId: id } });
      if (input.items) await tx.shipmentItem.deleteMany({ where: { shipmentId: id } });
      if (header.materials) {
        await moveStock(tx, s.customerId, ((s.materials ?? []) as Material[]), 1);
        header.materials = await moveStock(tx, s.customerId, header.materials as Material[], -1);
      }
      const u = await tx.shipment.update({
        where: { id },
        data: {
          awbNo,
          serviceId,
          hubId: input.hubId,
          docType: input.docType,
          referenceNo: input.referenceNo,
          shipper: input.shipper,
          consignee: input.consignee,
          destCountry: consignee.country,
          destCity: consignee.city,
          destPincode: consignee.pincode,
          pieces,
          declaredValue: exp ? exp.declared : input.declaredValue,
          csbForm: exp?.csbForm,
          currency: input.currency,
          contents: input.contents,
          paymentMode: input.paymentMode,
          ...header,
          ...priced.data,
          expectedDeliveryAt,
          tatDays,
          boxes: input.boxes ? { create: input.boxes } : undefined,
          items: input.items ? { create: input.items } : undefined,
        },
      });
      await settleShipment(tx, id, user.id, hasPermission(user.permissions, 'accounts:credit_override'));
      return u;
    });
    const lines = (rows: Record<string, unknown>[]) => rows.map((r) => Object.entries(r).filter(([k, v]) => !/^(id|shipmentId|createdAt|updatedAt)$/.test(k) && v !== null && v !== '').map(([k, v]) => `${k}=${String(v)}`).join(' ')).join('\n');
    const fresh = await this.prisma.shipment.findUniqueOrThrow({ where: { id }, include: { boxes: true, items: true } });
    const { boxes: oldBoxes, items: oldItems, ...oldRow } = s;
    const { boxes: newBoxes, items: newItems, ...newRow } = fresh;
    const changes = diff({ ...oldRow, boxes: lines(oldBoxes), items: lines(oldItems) }, { ...newRow, boxes: lines(newBoxes), items: lines(newItems) });
    await audit(this.prisma, user.id, 'shipment', id, 'update', {
      changes,
      ...input,
      // Before / after, for the grand total history and weight history reports.
      _before: { taxableAmount: s.taxableAmount, freight: s.freight, actualWeight: s.actualWeight, volumetricWeight: s.volumetricWeight, chargeableWeight: s.chargeableWeight },
      _after: { taxableAmount: updated.taxableAmount, freight: updated.freight, actualWeight: updated.actualWeight, volumetricWeight: updated.volumetricWeight, chargeableWeight: updated.chargeableWeight },
    });
    return this.get(updated.id, user);
  }

  async inScan(idOrAwb: string, weight: number | undefined, user: AuthUser) {
    const s = await this.prisma.shipment.findFirst({ where: { OR: [{ id: idOrAwb }, { awbNo: idOrAwb.toUpperCase() }] } });
    if (!s) throw new NotFoundException('Shipment not found');
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    if (s.inScannedAt) throw new BadRequestException(`Already in-scanned at ${s.inScannedAt.toISOString()}`);
    // Customer switch "Check credit limit while in-scan": over the limit, the hub cannot receive it.
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: s.customerId }, select: { code: true, creditLimit: true, settings: true } });
    if (switchOn(c.settings, 'check_credit_limit_while_inscan') && s.paymentMode === 'CREDIT' && D(c.creditLimit as any).gt(0) && !hasPermission(user.permissions, 'accounts:credit_override')) {
      const { exposure } = await customerExposure(this.prisma, s.customerId);
      if (exposure.gt(c.creditLimit as any)) throw new BadRequestException(`Credit limit crossed for ${c.code} (limit ${money(D(c.creditLimit as any))}, outstanding + unbilled ${money(exposure)}). In-scan after payment or a higher limit.`);
    }
    await this.prisma.shipment.update({
      where: { id: s.id },
      data: {
        status: ['BOOKED', 'PICKED_UP'].includes(s.status) ? 'IN_SCANNED' : undefined,
        inScannedAt: new Date(),
        inScanWeight: weight,
        events: { create: { code: 'IN_SCANNED', description: 'Received at hub', eventAt: new Date(), source: 'SYSTEM', createdById: user.id } },
      },
    });
    // A heavier scale weight re-rates the shipment (until it is invoiced).
    if (weight && D(weight).gt(s.actualWeight) && !s.invoiceId) {
      await this.update(s.id, { actualWeight: weight }, { ...user, permissions: [...user.permissions, 'awb.weight:edit_after_inscan', 'awb:unlock'] });
    }
    return this.get(s.id, user);
  }

  async bookWithCarrier(id: string, user: AuthUser) {
    const s = await this.prisma.shipment.findUnique({
      where: { id },
      include: { service: { include: { vendor: true } }, boxes: true, items: true },
    });
    if (!s) throw new NotFoundException();
    if (s.onHold) throw new BadRequestException(`AWB ${s.awbNo} is on hold: ${s.holdReason ?? ''}`);
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    if (s.forwardingNo) throw new BadRequestException(`Already booked with carrier: ${s.forwardingNo}`);

    const payload: CarrierShipment = {
      awbNo: s.awbNo,
      bookingDate: s.bookingDate,
      serviceCode: this.carriers.apiCodeFor(s.service, s.docType, s.actualWeight.toNumber()),
      docType: s.docType === 'DOX' ? 'DOX' : 'NDOX',
      shipper: s.shipper as unknown as Address,
      consignee: s.consignee as unknown as Address,
      pieces: s.pieces,
      actualWeight: s.actualWeight.toNumber(),
      chargeableWeight: s.chargeableWeight.toNumber(),
      boxes: s.boxes.map((b) => ({ length: b.length.toNumber(), breadth: b.breadth.toNumber(), height: b.height.toNumber(), weight: b.weight.toNumber() })),
      items: s.items.map((i) => ({ description: i.description, hsCode: i.hsCode ?? undefined, quantity: i.quantity, unitValue: i.unitValue.toNumber() })),
      declaredValue: s.declaredValue.toNumber(),
      currency: s.currency,
      contents: s.contents ?? undefined,
      referenceNo: s.referenceNo ?? undefined,
    };
    const result = await this.carriers.book(s.id, s.service, payload);
    const label = result.labels[0];
    await this.prisma.shipment.update({
      where: { id },
      data: {
        forwardingNo: result.forwardingNo,
        labelFormat: label?.format,
        labelData: label?.data,
        events: {
          create: { code: 'CARRIER_BOOKED', description: `Booked with ${s.service.vendor.name}`, eventAt: new Date(), source: 'SYSTEM', createdById: user.id },
        },
      },
    });
    await audit(this.prisma, user.id, 'shipment', id, 'carrier_book', { forwardingNo: result.forwardingNo });
    return this.get(id, user);
  }

  async setForwardingNo(id: string, forwardingNo: string, user: AuthUser) {
    const s = await this.prisma.shipment.findUnique({ where: { id } });
    if (!s) throw new NotFoundException();
    await this.prisma.shipment.update({ where: { id }, data: { forwardingNo } });
    await audit(this.prisma, user.id, 'shipment', id, 'forwarding_no', { from: s.forwardingNo, to: forwardingNo });
    return this.get(id, user);
  }

  async label(id: string, user: AuthUser) {
    const s = await this.prisma.shipment.findFirst({ where: { AND: [{ OR: [{ id }, { awbNo: id.toUpperCase() }] }, this.hubScope(user)] } });
    if (!s || (user.customerId && s.customerId !== user.customerId)) throw new NotFoundException();
    if (!s.labelData) throw new NotFoundException('No carrier label for this shipment');
    return { id: s.id, format: s.labelFormat ?? 'PDF', data: Buffer.from(s.labelData, 'base64'), awbNo: s.awbNo };
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const s = await this.prisma.shipment.findUnique({ where: { id } });
    if (!s) throw new NotFoundException();
    if (s.status === 'CANCELLED') throw new BadRequestException('Already cancelled');
    if (s.invoiceId) throw new BadRequestException('Shipment is invoiced. Cancel the invoice first.');
    if (s.bagId || (await this.prisma.shipmentPart.count({ where: { shipmentId: s.id, bagId: { not: null } } }))) throw new BadRequestException('Remove the shipment from its bag first.');
    await this.prisma.$transaction(async (tx) => {
      await tx.shipment.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          onHold: false,
          cancelReason: reason,
          cancelledAt: new Date(),
          cancelledById: user.id,
          events: { create: { code: 'CANCELLED', description: `Cancelled: ${reason}`, eventAt: new Date(), source: 'MANUAL', createdById: user.id } },
        },
      });
      await settleShipment(tx, id, user.id); // wallet money back
      if (s.materials) await moveStock(tx, s.customerId, s.materials as Material[], 1); // stock back
    });
    await audit(this.prisma, user.id, 'shipment', id, 'cancel', { reason });
    return this.get(id, user);
  }
}

/** JSON address / item copied back into a booking: drop nulls so optional fields stay optional. */
function stripNulls<T>(o: T): any {
  if (!o || typeof o !== 'object') return o;
  return Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined));
}
