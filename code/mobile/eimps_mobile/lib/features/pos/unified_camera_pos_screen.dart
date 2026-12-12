import 'package:flutter/material.dart';
import '../../core/network/eimps_api_client.dart';
import '../../core/theme/eimps_theme.dart';
import '../../domain/pos_models.dart';

class UnifiedCameraPosScreen extends StatefulWidget {
  final CashierMembershipStatus cashierStatus;
  final OrderDraft order;
  final List<CatalogItem> catalog;
  final VoidCallback onOrderChanged;
  final EimpsApiClient? apiClient;

  const UnifiedCameraPosScreen({
    super.key,
    required this.cashierStatus,
    required this.order,
    required this.catalog,
    required this.onOrderChanged,
    this.apiClient,
  });

  @override
  State<UnifiedCameraPosScreen> createState() => _UnifiedCameraPosScreenState();
}

class _UnifiedCameraPosScreenState extends State<UnifiedCameraPosScreen> {
  String _scannerStatus = 'QR+OCR+SMS Ready';
  String? _serverSaleId;

  Future<String> _ensureServerOrder() async {
    if (_serverSaleId != null) return _serverSaleId!;
    final created = await widget.apiClient!.createOrder(
      shopId: 'shop-bole-01',
      idempotencyKey: 'ord-${DateTime.now().microsecondsSinceEpoch}',
    );
    final id = (created['id'] as String?) ?? '';
    if (id.isEmpty) {
      throw StateError('Server did not return sale id');
    }
    _serverSaleId = id;
    return id;
  }

  Future<void> _captureSampleSmsVoucher() async {
    if (widget.cashierStatus != CashierMembershipStatus.active) return;
    const sampleSms =
        'Dear Dawit Hailu, You have received ETB 1,250.00 from 0911556677 on 10/12/2026 14:22 via telebirr to account 251911000001. Transaction number: TB7721904.';
    final voucher = SmsTextVoucherParser.parseTelebirrSms(sampleSms);
    setState(() {
      widget.order.captureVoucher(voucher);
      _scannerStatus = 'SMS FinancialVoucher Parsed (${voucher.transactionRef})';
    });
    widget.onOrderChanged();

    if (widget.apiClient != null) {
      final saleId = await _ensureServerOrder();
      await widget.apiClient!.submitReceiptOrSms(
        saleId: saleId,
        imageBytes: const [0xff, 0xd8, 0xff, 0xe0],
        captureMode: 'SMS_MESSAGE',
        rawOcrText: sampleSms,
        idempotencyKey: 'rcpt-${voucher.transactionRef}',
      );
    }
  }

  Future<void> _confirmAndPostSale() async {
    if (widget.order.lines.isEmpty) {
      setState(() {
        widget.order.promptRegisterItems = true;
        _scannerStatus = 'Register item(s) before posting';
      });
      return;
    }
    if (widget.apiClient != null) {
      final saleId = await _ensureServerOrder();
      await widget.apiClient!.confirmSale(
        saleId: saleId,
        idempotencyKey: 'confirm-$saleId-${widget.order.voucher?.transactionRef ?? 'local'}',
      );
      _serverSaleId = null;
    }
    setState(() {
      _scannerStatus = 'Sale Posted (${widget.order.grandTotal.toEtb()})';
    });
  }

  Future<void> _applyFeeAndTip({double? serviceFeeEtb, double? tipEtb}) async {
    if (widget.cashierStatus != CashierMembershipStatus.active) return;
    setState(() {
      if (serviceFeeEtb != null) widget.order.serviceFee = Money.fromEtb(serviceFeeEtb);
      if (tipEtb != null) widget.order.tipAmount = Money.fromEtb(tipEtb);
      _scannerStatus = 'Updated Fees & Tips (${widget.order.grandTotal.toEtb()})';
    });
    widget.onOrderChanged();

    if (widget.apiClient != null) {
      try {
        final saleId = await _ensureServerOrder();
        await widget.apiClient!.updateFeesAndTip(
          saleId: saleId,
          serviceFeeEtb: serviceFeeEtb,
          tipEtb: tipEtb,
          idempotencyKey: 'fees-$saleId-${serviceFeeEtb ?? 0}-${tipEtb ?? 0}',
        );
      } catch (err) {
        if (mounted) {
          setState(() => _scannerStatus = 'Fee/Tip sync error: $err');
        }
      }
    }
  }

  Future<void> _scanCatalogItem(CatalogItem item) async {
    if (widget.cashierStatus != CashierMembershipStatus.active) return;
    final route = QrRouter.route(item.qrPayload);
    if (route.kind == QrRouteKind.item) {
      setState(() {
        widget.order.addItem(item);
        _scannerStatus = 'Added ${item.name}';
      });
      widget.onOrderChanged();

      if (widget.apiClient != null) {
        final saleId = await _ensureServerOrder();
        await widget.apiClient!.addOrderItem(
          saleId: saleId,
          itemId: item.id,
          quantity: 1,
          idempotencyKey: 'line-$saleId-${item.id}-${widget.order.lines.length}',
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final isActive = widget.cashierStatus == CashierMembershipStatus.active;
    if (!isActive) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Card(
            color: EimpsTheme.dustyCoral,
            child: const Padding(
              padding: EdgeInsets.all(20),
              child: Text(
                'POS Locked: Your Cashier membership is not ACTIVE. Ask the Merchant to activate your device.',
                textAlign: TextAlign.center,
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
            ),
          ),
        ),
      );
    }

    return ListView(
      padding: const EdgeInsets.all(14),
      children: [
        // Embedded Camera Frame (Olive Charcoal + Glowing Sky Blue Reticle)
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: EimpsTheme.oliveCharcoal,
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                runSpacing: 6,
                children: [
                  const Text(
                    'EIMPS POS · Addis Ababa',
                    style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: EimpsTheme.paleMint,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      _scannerStatus,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  border: Border.all(color: EimpsTheme.skyBlue, width: 2),
                  borderRadius: BorderRadius.circular(14),
                  color: Colors.black26,
                ),
                child: Column(
                  children: [
                    const Text(
                      'Unified Camera: Receipt QR · SMS Text Message · Item QR',
                      style: TextStyle(color: EimpsTheme.skyBlue, fontWeight: FontWeight.w600, fontSize: 12),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        FilledButton(
                          style: FilledButton.styleFrom(backgroundColor: EimpsTheme.skyBlue, foregroundColor: Colors.black87),
                          onPressed: _captureSampleSmsVoucher,
                          child: const Text('Capture SMS Voucher'),
                        ),
                        OutlinedButton(
                          style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                          onPressed: () => _scanCatalogItem(widget.catalog.first),
                          child: Text('Scan ${widget.catalog.first.sku}'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // Mandatory Prompt to Register Items after Payment Photo if Order is Empty
        if (widget.order.promptRegisterItems)
          Card(
            color: EimpsTheme.peachCream,
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Action Required: Register Order Item(s)',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                  ),
                  const SizedBox(height: 6),
                  const Text('Payment SMS/Receipt captured. Scan or tap item(s) to bind them to this order.'),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    children: widget.catalog
                        .map((it) => ActionChip(
                              backgroundColor: EimpsTheme.skyBlue,
                              label: Text('+ ${it.name}'),
                              onPressed: () => _scanCatalogItem(it),
                            ))
                        .toList(),
                  ),
                ],
              ),
            ),
          ),

        // Order Lines + Tips & Service Fee
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text('Order Summary & Fees/Tips', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                const SizedBox(height: 8),
                ...widget.order.lines.map((l) => ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text('${l.item.name} x${l.quantity}'),
                      subtitle: Text('Shelf ${l.item.shelfCode}'),
                      trailing: Text(l.lineTotal.toEtb(), style: EimpsTheme.moneyStyle),
                    )),
                Row(
                  children: [
                    ActionChip(
                      label: const Text('+ Service Fee 20 ETB'),
                      onPressed: () => _applyFeeAndTip(serviceFeeEtb: 20),
                    ),
                    const SizedBox(width: 8),
                    ActionChip(
                      label: const Text('+ Tip 50 ETB'),
                      onPressed: () => _applyFeeAndTip(tipEtb: 50),
                    ),
                  ],
                ),
                const Divider(),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: EimpsTheme.peachCream,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Grand Total (incl. VAT, Fee & Tip)', style: TextStyle(fontWeight: FontWeight.w700)),
                      Text(widget.order.grandTotal.toEtb(), style: EimpsTheme.moneyStyle),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: _confirmAndPostSale,
                  child: const Text('Confirm & Post Sale'),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
