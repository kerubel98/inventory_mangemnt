import { CatalogService, ItemQrCode, type Item } from '../catalog/catalog.ts';

export type QrRouteKind =
  | 'ITEM'
  | 'SALES_VOUCHER'
  | 'GIFT_VOUCHER'
  | 'PAYMENT_RECEIPT'
  | 'PAYMENT_REQUEST'
  | 'UNKNOWN';

export interface QrResolutionResult {
  kind: QrRouteKind;
  autoOpenUrl: false; // Strictly prohibited on client devices (INV-4)
  item?: Item;
  provider?: string;
  rawText: string;
  metadata?: Record<string, string>;
}

export interface QrHandler {
  canHandle(rawPayload: string): boolean;
  handle(rawPayload: string): QrResolutionResult;
}

export class ItemQrHandler implements QrHandler {
  private readonly catalog: CatalogService;
  constructor(catalog: CatalogService) {
    this.catalog = catalog;
  }

  canHandle(raw: string): boolean {
    return raw.startsWith('INV1|');
  }

  handle(raw: string): QrResolutionResult {
    const check = ItemQrCode.verify(raw);
    if (!check.valid) throw new Error('INVALID_ITEM_QR_SIGNATURE');
    const item = this.catalog.getItemByQr(raw);
    return { kind: 'ITEM', autoOpenUrl: false, item, rawText: raw };
  }
}

export class SalesVoucherQrHandler implements QrHandler {
  canHandle(raw: string): boolean {
    return raw.startsWith('MOR1|') || raw.includes('mor.gov.et/verify');
  }

  handle(raw: string): QrResolutionResult {
    return { kind: 'SALES_VOUCHER', autoOpenUrl: false, rawText: raw, metadata: { irnHint: raw } };
  }
}

export class GiftVoucherQrHandler implements QrHandler {
  canHandle(raw: string): boolean {
    return raw.startsWith('VCH1|');
  }

  handle(raw: string): QrResolutionResult {
    return { kind: 'GIFT_VOUCHER', autoOpenUrl: false, rawText: raw };
  }
}

export class PaymentReceiptQrHandler implements QrHandler {
  canHandle(raw: string): boolean {
    const lower = raw.toLowerCase();
    return (
      lower.includes('transactioninfo.ethiotelecom.et') ||
      lower.includes('apps.cbe.com.et') ||
      lower.startsWith('TB_RCPT|') ||
      lower.startsWith('CBE_RCPT|')
    );
  }

  handle(raw: string): QrResolutionResult {
    const provider = raw.toLowerCase().includes('cbe') ? 'cbe' : 'telebirr';
    return { kind: 'PAYMENT_RECEIPT', autoOpenUrl: false, provider, rawText: raw };
  }
}

export class PaymentRequestQrHandler implements QrHandler {
  canHandle(raw: string): boolean {
    return raw.startsWith('PAYREQ1|');
  }

  handle(raw: string): QrResolutionResult {
    return { kind: 'PAYMENT_REQUEST', autoOpenUrl: false, rawText: raw };
  }
}

export class UnknownQrHandler implements QrHandler {
  canHandle(): boolean {
    return true;
  }

  handle(raw: string): QrResolutionResult {
    return { kind: 'UNKNOWN', autoOpenUrl: false, rawText: raw };
  }
}

export class QrRouter {
  private readonly handlers: QrHandler[];

  constructor(catalog: CatalogService) {
    this.handlers = [
      new ItemQrHandler(catalog),
      new SalesVoucherQrHandler(),
      new GiftVoucherQrHandler(),
      new PaymentReceiptQrHandler(),
      new PaymentRequestQrHandler(),
      new UnknownQrHandler(),
    ];
  }

  route(rawPayload: string): QrResolutionResult {
    const handler = this.handlers.find((h) => h.canHandle(rawPayload))!;
    return handler.handle(rawPayload);
  }
}
