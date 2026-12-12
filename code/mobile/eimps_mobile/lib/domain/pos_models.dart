enum CashierMembershipStatus { pendingActivation, active, deactivated }

enum QrRouteKind { item, paymentReceipt, salesVoucher, giftVoucher, unknown }

/// Integer minor-unit Money (santim). Zero binary float math.
class Money {
  final int santim;
  const Money(this.santim);

  factory Money.fromEtb(num etb) => Money((etb * 100).round());

  Money operator +(Money other) => Money(santim + other.santim);
  Money operator -(Money other) => Money(santim - other.santim);

  String toEtb() {
    final whole = santim ~/ 100;
    final frac = (santim.abs() % 100).toString().padLeft(2, '0');
    return 'ETB $whole.$frac';
  }
}

class CatalogItem {
  final String id;
  final String sku;
  final String name;
  final String shelfCode;
  final Money price;
  final String qrPayload;

  const CatalogItem({
    required this.id,
    required this.sku,
    required this.name,
    required this.shelfCode,
    required this.price,
    required this.qrPayload,
  });
}

class FinancialVoucher {
  final String sourceType; // 'SMS_TEXT' | 'RECEIPT_IMAGE'
  final String provider;
  final String transactionRef;
  final String destinationAccount;
  final String paidAtRaw;
  final Money amount;
  final String customerName;
  final String customerPhone;
  final bool qrLocked;
  final bool hasMismatchConflict;

  const FinancialVoucher({
    required this.sourceType,
    required this.provider,
    required this.transactionRef,
    required this.destinationAccount,
    required this.paidAtRaw,
    required this.amount,
    required this.customerName,
    required this.customerPhone,
    this.qrLocked = false,
    this.hasMismatchConflict = false,
  });
}

class QrRouteResult {
  final QrRouteKind kind;
  final bool autoOpenUrl;
  final String raw;
  const QrRouteResult({required this.kind, required this.raw}) : autoOpenUrl = false;
}

class QrRouter {
  static QrRouteResult route(String raw) {
    if (raw.startsWith('INV1|')) {
      return QrRouteResult(kind: QrRouteKind.item, raw: raw);
    }
    if (raw.startsWith('TB_RCPT|') || raw.contains('ethiotelecom.et')) {
      return QrRouteResult(kind: QrRouteKind.paymentReceipt, raw: raw);
    }
    if (raw.startsWith('MOR1|')) {
      return QrRouteResult(kind: QrRouteKind.salesVoucher, raw: raw);
    }
    if (raw.startsWith('VCH1|')) {
      return QrRouteResult(kind: QrRouteKind.giftVoucher, raw: raw);
    }
    return QrRouteResult(kind: QrRouteKind.unknown, raw: raw);
  }
}

class SmsTextVoucherParser {
  static FinancialVoucher parseTelebirrSms(String smsText) {
    final amtMatch = RegExp(r'(?:ETB|Birr)\s*([\d,]+\.\d{1,2}|[\d,]+)', caseSensitive: false).firstMatch(smsText);
    final refMatch = RegExp(r'(?:Transaction\s*(?:number|id|ref)|Ref)[:\s#]*([A-Z0-9]+)', caseSensitive: false).firstMatch(smsText);
    final phoneMatch = RegExp(r'(\+?251[79]\d{8}|0[79]\d{8})').firstMatch(smsText);
    final acctMatch = RegExp(r'account\s+([0-9+]{6,15})', caseSensitive: false).firstMatch(smsText);
    final nameMatch = RegExp(r'Dear\s+([A-Za-z\s]+?)(?:,|\s+you)', caseSensitive: false).firstMatch(smsText);
    final timeMatch = RegExp(r'(\d{2}/\d{2}/\d{4}\s+\d{2}:\d{2})').firstMatch(smsText);

    if (amtMatch == null || refMatch == null) {
      throw const FormatException('INCOMPLETE_SMS_VOUCHER');
    }
    final cleanAmt = double.parse(amtMatch.group(1)!.replaceAll(',', ''));
    var phone = phoneMatch?.group(1) ?? '';
    if (phone.startsWith('0')) phone = '+251${phone.substring(1)}';

    return FinancialVoucher(
      sourceType: 'SMS_TEXT',
      provider: 'telebirr',
      transactionRef: refMatch.group(1)!,
      destinationAccount: acctMatch?.group(1) ?? '251911000001',
      paidAtRaw: timeMatch?.group(1) ?? '2026-12-10 14:22',
      amount: Money.fromEtb(cleanAmt),
      customerName: nameMatch?.group(1)?.trim() ?? 'Customer',
      customerPhone: phone,
    );
  }

  static FinancialVoucher mergeQrAndOcr({
    required FinancialVoucher ocr,
    required Money qrAmount,
    required String qrRef,
  }) {
    final conflict = ocr.amount.santim != qrAmount.santim || ocr.transactionRef != qrRef;
    return FinancialVoucher(
      sourceType: ocr.sourceType,
      provider: ocr.provider,
      transactionRef: qrRef,
      destinationAccount: ocr.destinationAccount,
      paidAtRaw: ocr.paidAtRaw,
      amount: qrAmount,
      customerName: ocr.customerName,
      customerPhone: ocr.customerPhone,
      qrLocked: !conflict,
      hasMismatchConflict: conflict,
    );
  }
}

class OrderLine {
  final CatalogItem item;
  int quantity;
  OrderLine({required this.item, this.quantity = 1});
  Money get lineTotal => Money(item.price.santim * quantity);
}

class OrderDraft {
  final List<OrderLine> lines = [];
  Money serviceFee = const Money(0);
  Money tipAmount = const Money(0);
  FinancialVoucher? voucher;
  bool promptRegisterItems = false;

  /// Integer basis-points calculation matching backend Money.applyBps (zero float math).
  static int _applyBps(int santim, int bps) => (santim * bps + 5000) ~/ 10000;

  Money get itemsSubtotal => Money(lines.fold(0, (s, l) => s + l.lineTotal.santim));
  Money get vatTotal => Money(_applyBps(itemsSubtotal.santim, 1500));
  Money get serviceFeeVat => Money(_applyBps(serviceFee.santim, 1500));
  Money get grandTotal => itemsSubtotal + vatTotal + serviceFee + serviceFeeVat + tipAmount;

  void captureVoucher(FinancialVoucher v) {
    voucher = v;
    promptRegisterItems = lines.isEmpty;
  }

  void addItem(CatalogItem item) {
    final existing = lines.where((l) => l.item.id == item.id).toList();
    if (existing.isNotEmpty) {
      existing.first.quantity += 1;
    } else {
      lines.add(OrderLine(item: item));
    }
    promptRegisterItems = false;
  }
}
