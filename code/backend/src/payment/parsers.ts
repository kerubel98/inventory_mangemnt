import { randomUUID } from 'node:crypto';
import { Money } from '../shared/money.ts';
import { normalizeEthiopianPhone, parseAddisTimestampToUtc } from '../shared/ethiopian.ts';
import { perceptualHashHamming, sha256Hex, validateImageMagicBytes } from '../shared/crypto.ts';

export type PaymentProvider = 'telebirr' | 'cbe' | 'cbebirr' | 'awash' | 'dashen' | 'cash' | 'other';
export type SourceChannel = 'QR_AND_OCR' | 'SMS_TEXT_OCR' | 'MANUAL';

export interface OcrResult {
  rawText: string;
  confidence: number;
}

export interface ParsedReceipt {
  provider: PaymentProvider;
  transactionRef: string;
  amount: Money;
  payerName: string;
  payerPhone: string | null;
  destinationAccount: string;
  destinationName: string;
  paidAt: Date;
  confidence: number;
  sourceType: 'RECEIPT_IMAGE' | 'SMS_TEXT';
  qrVerified: boolean;
  mismatchReasons: string[];
}

export interface FinancialVoucher {
  id: string;
  orderId: string;
  paymentId: string | null;
  receiptImageId: string;
  sourceType: 'SMS_TEXT' | 'RECEIPT_IMAGE' | 'QR_VOUCHER';
  provider: PaymentProvider;
  transactionRef: string;
  destinationAccount: string;
  paidAt: string;
  amount: Money;
  customerName: string | null;
  customerPhone: string | null;
  rawText: string;
  confidence: number;
  status: 'PARSED' | 'VERIFIED' | 'FLAGGED';
}

export interface ReceiptParser {
  readonly provider: PaymentProvider;
  canParse(ocr: OcrResult): boolean;
  parse(ocr: OcrResult): ParsedReceipt;
}

function tryNormalizePhone(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return normalizeEthiopianPhone(raw);
  } catch {
    return null;
  }
}

export class TelebirrReceiptParser implements ReceiptParser {
  readonly provider: PaymentProvider = 'telebirr';

  canParse(ocr: OcrResult): boolean {
    const t = ocr.rawText.toLowerCase();
    return t.includes('telebirr') && !t.includes('dear ');
  }

  parse(ocr: OcrResult): ParsedReceipt {
    const text = ocr.rawText;
    const ref = /(?:Transaction\s*(?:No|ID|Ref)[:\s#]*)([A-Z0-9\-]+)/i.exec(text)?.[1];
    const amt = /(?:ETB|Birr|ብር)\s*([\d,]+\.\d{1,2}|[\d,]+)/i.exec(text)?.[1]
      ?? /([\d,]+\.\d{2})\s*(?:ETB|Birr)/i.exec(text)?.[1];
    const destAcct = /(?:To\s*Account|Receiver\s*Account|Till)[:\s]*([0-9+]{6,15})/i.exec(text)?.[1];
    const destName = /(?:To\s*Name|Receiver)[:\s]*([^\n\r]+)/i.exec(text)?.[1]?.trim() ?? 'Shop Till';
    const payerName = /(?:From|Payer)[:\s]*([^\n\r]+)/i.exec(text)?.[1]?.trim() ?? 'Customer';
    const phone = /(?:Phone|Tel)[:\s]*(\+?251[79]\d{8}|0[79]\d{8})/i.exec(text)?.[1];
    const timeStr = /(?:Date|Time|Paid\s*At)[:\s]*(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)/i.exec(text)?.[1];

    if (!ref || !amt || !destAcct || !timeStr) {
      throw new Error('INCOMPLETE_TELEBIRR_RECEIPT');
    }

    return {
      provider: 'telebirr',
      transactionRef: ref.trim(),
      amount: Money.fromEtb(amt),
      payerName,
      payerPhone: tryNormalizePhone(phone),
      destinationAccount: destAcct.trim(),
      destinationName: destName,
      paidAt: parseAddisTimestampToUtc(timeStr),
      confidence: ocr.confidence,
      sourceType: 'RECEIPT_IMAGE',
      qrVerified: false,
      mismatchReasons: [],
    };
  }
}

export class CbeReceiptParser implements ReceiptParser {
  readonly provider: PaymentProvider = 'cbe';

  canParse(ocr: OcrResult): boolean {
    const t = ocr.rawText.toLowerCase();
    return (t.includes('commercial bank of ethiopia') || /\bft[0-9a-z]{6,}/i.test(t)) && !t.includes('dear ');
  }

  parse(ocr: OcrResult): ParsedReceipt {
    const text = ocr.rawText;
    const ref = /\b(FT[0-9A-Z]{6,})\b/i.exec(text)?.[1]
      ?? /(?:Reference|Ref\s*No)[:\s]*([A-Z0-9]+)/i.exec(text)?.[1];
    const amt = /(?:Amount|Transferred|ETB|Birr)[:\s]*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|[\d,]+)/i.exec(text)?.[1];
    const destAcct = /(?:Receiver\s*Account|Credit\s*Account|To)[:\s]*([0-9]{8,16})/i.exec(text)?.[1];
    const payerName = /(?:Payer|Debited\s*From|Sender)[:\s]*([^\n\r]+)/i.exec(text)?.[1]?.trim() ?? 'Customer';
    const phone = /(\+?251[79]\d{8}|0[79]\d{8})/.exec(text)?.[1];
    const timeStr = /(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)/.exec(text)?.[1];

    if (!ref || !amt || !destAcct || !timeStr) {
      throw new Error('INCOMPLETE_CBE_RECEIPT');
    }

    return {
      provider: 'cbe',
      transactionRef: ref.trim().toUpperCase(),
      amount: Money.fromEtb(amt),
      payerName,
      payerPhone: tryNormalizePhone(phone),
      destinationAccount: destAcct.trim(),
      destinationName: 'CBE Account',
      paidAt: parseAddisTimestampToUtc(timeStr),
      confidence: ocr.confidence,
      sourceType: 'RECEIPT_IMAGE',
      qrVerified: false,
      mismatchReasons: [],
    };
  }
}

/**
 * Parses photographed confirmation SMS text messages into structured FinancialVouchers.
 */
export class TelebirrSmsTextParser implements ReceiptParser {
  readonly provider: PaymentProvider = 'telebirr';

  canParse(ocr: OcrResult): boolean {
    const t = ocr.rawText.toLowerCase();
    return (t.includes('dear') || t.includes('received')) && (t.includes('telebirr') || t.includes('transaction number'));
  }

  parse(ocr: OcrResult): ParsedReceipt {
    const text = ocr.rawText;
    const customerName = /Dear\s+([A-Za-z\u1200-\u137F\s]+?)(?:,|\s+you\s+have|\s+your)/i.exec(text)?.[1]?.trim() ?? 'Customer';
    const amt = /(?:received|paid|transferred)\s*(?:ETB|Birr)\s*([\d,]+\.\d{1,2}|[\d,]+)/i.exec(text)?.[1]
      ?? /(?:ETB|Birr)\s*([\d,]+\.\d{1,2}|[\d,]+)/i.exec(text)?.[1];
    const phone = /(?:from|by)\s+(\+?251[79]\d{8}|0[79]\d{8})/i.exec(text)?.[1] ?? /(\+?251[79]\d{8}|0[79]\d{8})/.exec(text)?.[1];
    const destAcct = /(?:account|to)\s+([0-9+]{6,15})/i.exec(text)?.[1] ?? '251911000000';
    const ref = /(?:transaction\s*(?:number|id|ref)|ref)[:\s#]*([A-Z0-9]+)/i.exec(text)?.[1];
    const timeStr = /(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)/.exec(text)?.[1];

    if (!amt || !ref || !timeStr) {
      throw new Error('INCOMPLETE_TELEBIRR_SMS_TEXT');
    }

    return {
      provider: 'telebirr',
      transactionRef: ref.trim(),
      amount: Money.fromEtb(amt),
      payerName: customerName,
      payerPhone: tryNormalizePhone(phone),
      destinationAccount: destAcct.trim(),
      destinationName: 'Telebirr SMS',
      paidAt: parseAddisTimestampToUtc(timeStr),
      confidence: ocr.confidence,
      sourceType: 'SMS_TEXT',
      qrVerified: false,
      mismatchReasons: [],
    };
  }
}

export class CbeSmsTextParser implements ReceiptParser {
  readonly provider: PaymentProvider = 'cbe';

  canParse(ocr: OcrResult): boolean {
    const t = ocr.rawText.toLowerCase();
    return (t.includes('your account') || t.includes('credited')) && (t.includes('cbe') || /\bft[0-9a-z]{6,}/i.test(t));
  }

  parse(ocr: OcrResult): ParsedReceipt {
    const text = ocr.rawText;
    const destAcct = /(?:Account|Acct)\s*([0-9*]{6,16})/i.exec(text)?.[1];
    const amt = /(?:credited\s*with|ETB|Birr)\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|[\d,]+)/i.exec(text)?.[1];
    const ref = /\b(FT[0-9A-Z]{6,})\b/i.exec(text)?.[1] ?? /(?:Ref|ID)[:\s]*([A-Z0-9]+)/i.exec(text)?.[1];
    const customerName = /(?:from|by)\s+([A-Za-z\u1200-\u137F\s]+?)(?=\s+(?:\+?251|0[79]\d|on\b|ref\b)|,|$)/i.exec(text)?.[1]?.trim() ?? 'Customer';
    const phone = /(\+?251[79]\d{8}|0[79]\d{8})/.exec(text)?.[1];
    const timeStr = /(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}(?::\d{2})?|\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)/.exec(text)?.[1];

    if (!amt || !ref || !destAcct || !timeStr) {
      throw new Error('INCOMPLETE_CBE_SMS_TEXT');
    }

    return {
      provider: 'cbe',
      transactionRef: ref.trim().toUpperCase(),
      amount: Money.fromEtb(amt),
      payerName: customerName,
      payerPhone: tryNormalizePhone(phone),
      destinationAccount: destAcct.trim(),
      destinationName: 'CBE SMS',
      paidAt: parseAddisTimestampToUtc(timeStr),
      confidence: ocr.confidence,
      sourceType: 'SMS_TEXT',
      qrVerified: false,
      mismatchReasons: [],
    };
  }
}

export class ReceiptParserFactory {
  private readonly parsers: ReceiptParser[];

  constructor(parsers?: ReceiptParser[]) {
    this.parsers = parsers ?? [
      new TelebirrSmsTextParser(),
      new CbeSmsTextParser(),
      new TelebirrReceiptParser(),
      new CbeReceiptParser(),
    ];
  }

  resolve(ocr: OcrResult): ReceiptParser {
    const match = this.parsers.find((p) => p.canParse(ocr));
    if (!match) throw new Error('UNSUPPORTED_RECEIPT');
    return match;
  }
}

export interface QrReceiptFields {
  provider: PaymentProvider;
  transactionRef: string;
  amount: Money;
  destinationAccount?: string;
  paidAt?: Date;
}

/**
 * Parses decoded receipt QR strings (e.g. TB_RCPT|ref|amount|acct|time or CBE_RCPT|...)
 * into structured QrReceiptFields for zero-trust ReceiptMerger cross-check (AUD-CODE-003).
 */
export function parseQrPayloadToReceiptFields(qrRaw: string): QrReceiptFields | null {
  const parts = qrRaw.split('|');
  if (parts.length >= 3 && (parts[0] === 'TB_RCPT' || parts[0] === 'CBE_RCPT')) {
    const provider: PaymentProvider = parts[0] === 'CBE_RCPT' ? 'cbe' : 'telebirr';
    const transactionRef = parts[1]?.trim();
    const amountStr = parts[2]?.trim();
    if (!transactionRef || !amountStr) return null;
    return {
      provider,
      transactionRef,
      amount: Money.fromEtb(amountStr),
      destinationAccount: parts[3]?.trim() || undefined,
      paidAt: parts[4] ? new Date(parts[4].trim()) : undefined,
    };
  }
  return null;
}

export class ReceiptMerger {
  static merge(ocrFields: ParsedReceipt, qrFields: QrReceiptFields | null): ParsedReceipt {
    if (!qrFields) return ocrFields;

    const mismatches: string[] = [...ocrFields.mismatchReasons];
    if (qrFields.transactionRef !== ocrFields.transactionRef) {
      mismatches.push(`ReceiptQrMismatch: ref QR=${qrFields.transactionRef} vs OCR=${ocrFields.transactionRef}`);
    }
    if (qrFields.amount.santim !== ocrFields.amount.santim) {
      mismatches.push(`ReceiptQrMismatch: amount QR=${qrFields.amount.toEtbString()} vs OCR=${ocrFields.amount.toEtbString()}`);
    }

    return {
      ...ocrFields,
      provider: qrFields.provider,
      transactionRef: qrFields.transactionRef, // QR wins
      amount: qrFields.amount,                 // QR wins
      destinationAccount: qrFields.destinationAccount ?? ocrFields.destinationAccount,
      paidAt: qrFields.paidAt ?? ocrFields.paidAt,
      confidence: mismatches.length === 0 ? 0.99 : 0.4,
      qrVerified: mismatches.length === 0,
      mismatchReasons: mismatches,
    };
  }
}

export interface ReceiptImageRecord {
  id: string;
  saleId: string;
  paymentId: string | null;
  shopId: string;
  capturedBy: string;
  storageKey: string;
  sha256: string;
  perceptualHash: string;
  mimeType: string;
  captureMode: 'RECEIPT' | 'SMS_MESSAGE';
  rawOcrText: string;
  qrRaw: string | null;
  status: 'uploaded' | 'scanned' | 'quarantined';
  capturedAt: string;
}

export class ReceiptImageStore {
  readonly images: ReceiptImageRecord[] = [];

  ingest(input: {
    saleId: string;
    paymentId?: string | null;
    shopId: string;
    capturedBy: string;
    imageBytes: Buffer;
    perceptualHash: string;
    captureMode: 'RECEIPT' | 'SMS_MESSAGE';
    rawOcrText: string;
    qrRaw?: string | null;
  }): { record: ReceiptImageRecord; duplicateDetected: boolean } {
    let mimeType: string;
    try {
      mimeType = validateImageMagicBytes(input.imageBytes);
    } catch (err) {
      const quarantined: ReceiptImageRecord = {
        id: randomUUID(),
        saleId: input.saleId,
        paymentId: input.paymentId ?? null,
        shopId: input.shopId,
        capturedBy: input.capturedBy,
        storageKey: `quarantine/${randomUUID()}`,
        sha256: sha256Hex(input.imageBytes),
        perceptualHash: input.perceptualHash,
        mimeType: 'application/octet-stream',
        captureMode: input.captureMode,
        rawOcrText: input.rawOcrText,
        qrRaw: input.qrRaw ?? null,
        status: 'quarantined',
        capturedAt: new Date().toISOString(),
      };
      this.images.push(quarantined);
      throw err;
    }

    const sha = sha256Hex(input.imageBytes);
    const duplicateDetected = this.images.some(
      (img) => img.sha256 === sha || perceptualHashHamming(img.perceptualHash, input.perceptualHash) <= 6
    );

    const record: ReceiptImageRecord = {
      id: randomUUID(),
      saleId: input.saleId,
      paymentId: input.paymentId ?? null,
      shopId: input.shopId,
      capturedBy: input.capturedBy,
      storageKey: `receipts/${input.shopId}/${randomUUID()}`,
      sha256: sha,
      perceptualHash: input.perceptualHash,
      mimeType,
      captureMode: input.captureMode,
      rawOcrText: input.rawOcrText,
      qrRaw: input.qrRaw ?? null,
      status: 'scanned',
      capturedAt: new Date().toISOString(),
    };
    this.images.push(record);
    return { record, duplicateDetected };
  }
}
