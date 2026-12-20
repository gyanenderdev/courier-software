import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { buildIrnPayload, DocType, irnHash } from './irn-payload';

export interface IrnResult {
  irn: string;
  ackNo: string;
  ackDate: Date;
  signedInvoice: string;
  signedQrCode: string;
}

/** The Invoice Registration Portal, reached through a GSP (or a sandbox). */
export interface IrpProvider {
  readonly mode: 'SANDBOX' | 'GSP';
  generate(payload: ReturnType<typeof buildIrnPayload>, docDate: Date): Promise<IrnResult>;
  cancel(irn: string, reasonCode: string, remark: string, sellerGstin: string): Promise<{ cancelledAt: Date }>;
}

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

/**
 * Works offline and answers like the IRP: same IRN formula, an ack number,
 * and a QR string shaped like the IRP's signed JWT (marked unsigned). For
 * testing only: nothing is reported to GST.
 */
export class SandboxIrp implements IrpProvider {
  readonly mode = 'SANDBOX' as const;

  async generate(payload: ReturnType<typeof buildIrnPayload>, docDate: Date): Promise<IrnResult> {
    const irn = irnHash(String(payload.SellerDtls.Gstin), payload.DocDtls.Typ as DocType, payload.DocDtls.No, docDate);
    const ackDate = new Date();
    const ackNo = `1${String(ackDate.getTime()).slice(-11)}${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`;
    const qrData = {
      SellerGstin: payload.SellerDtls.Gstin,
      BuyerGstin: payload.BuyerDtls.Gstin,
      DocNo: payload.DocDtls.No,
      DocTyp: payload.DocDtls.Typ,
      DocDt: payload.DocDtls.Dt,
      TotInvVal: payload.ValDtls.TotInvVal,
      ItemCnt: payload.ItemList.length,
      MainHsnCode: payload.ItemList[0]?.HsnCd,
      Irn: irn,
      IrnDt: ackDate.toISOString().replace('T', ' ').slice(0, 19),
      Sandbox: true,
    };
    return {
      irn,
      ackNo,
      ackDate,
      signedInvoice: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ data: JSON.stringify({ ...payload, Irn: irn, AckNo: ackNo }) })}.SANDBOX`,
      signedQrCode: `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ data: JSON.stringify(qrData) })}.SANDBOX`,
    };
  }

  async cancel() {
    return { cancelledAt: new Date() };
  }
}

/**
 * Live IRP through the company's GSP. Each GSP has its own login and
 * encryption steps, so this is filled in once the GSP and its API document
 * are chosen. Credentials only from env: EINVOICE_GSP_URL, EINVOICE_GSP_USER,
 * EINVOICE_GSP_PASSWORD, EINVOICE_GSP_CLIENT_ID, EINVOICE_GSP_CLIENT_SECRET.
 */
export class GspIrp implements IrpProvider {
  readonly mode = 'GSP' as const;

  private configured() {
    const missing = ['EINVOICE_GSP_URL', 'EINVOICE_GSP_USER', 'EINVOICE_GSP_PASSWORD', 'EINVOICE_GSP_CLIENT_ID', 'EINVOICE_GSP_CLIENT_SECRET'].filter((k) => !process.env[k]);
    if (missing.length) throw new BadRequestException(`E-invoice GSP is not set up (missing ${missing.join(', ')})`);
  }

  async generate(): Promise<IrnResult> {
    this.configured();
    throw new ServiceUnavailableException('Live GSP connection is not built yet. Share the GSP name and API document to connect it.');
  }

  async cancel(): Promise<{ cancelledAt: Date }> {
    this.configured();
    throw new ServiceUnavailableException('Live GSP connection is not built yet.');
  }
}

/** EINVOICE_MODE=gsp for the live IRP; anything else (default) is the sandbox. */
export function irpFromEnv(): IrpProvider {
  return (process.env.EINVOICE_MODE ?? 'sandbox').toLowerCase() === 'gsp' ? new GspIrp() : new SandboxIrp();
}
