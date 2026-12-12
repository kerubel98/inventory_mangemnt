import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:eimps_mobile/core/network/eimps_api_client.dart';
import 'package:eimps_mobile/domain/pos_models.dart';
import 'package:eimps_mobile/main.dart';

void main() {
  test('AC-PAR-05 & AC-MRG-02: Telebirr SMS text parses to FinancialVoucher and flags QR conflict', () {
    const sms =
        'Dear Dawit Hailu, You have received ETB 1,250.00 from 0911556677 on 10/12/2026 14:22 via telebirr to account 251911000001. Transaction number: TB7721904.';
    final voucher = SmsTextVoucherParser.parseTelebirrSms(sms);
    expect(voucher.sourceType, 'SMS_TEXT');
    expect(voucher.amount.santim, 125000);
    expect(voucher.customerPhone, '+251911556677');

    final conflict = SmsTextVoucherParser.mergeQrAndOcr(
      ocr: voucher,
      qrAmount: Money.fromEtb(125),
      qrRef: 'TB7721904',
    );
    expect(conflict.hasMismatchConflict, true);
    expect(conflict.amount.santim, 12500); // QR wins
  });

  test('AC-QRR-01: QrRouter classifies payloads and blocks autoOpenUrl', () {
    final itemRoute = QrRouter.route('INV1|m-addis-01|item-coffee-500|sig');
    expect(itemRoute.kind, QrRouteKind.item);
    expect(itemRoute.autoOpenUrl, false);

    final evilRoute = QrRouter.route('https://malicious.example/login');
    expect(evilRoute.kind, QrRouteKind.unknown);
    expect(evilRoute.autoOpenUrl, false);
  });

  testWidgets('AC-CSH-01 & AC-SALE-05 & AUD-CODE-006 & AUD-CODE-009: Cashier activates, captures SMS, registers item, and Confirm & Post Sale binds live server order ID', (tester) async {
    final ops = <PendingSyncOperation>[];
    final client = EimpsApiClient(
      baseUrl: 'http://localhost:8080',
      actorId: 'cashier-selam',
      actorRole: 'CASHIER',
      authToken: 'signed-jwt-demo',
      transport: (op) async {
        ops.add(op);
        if (op.path == '/api/v1/sales') return {'id': 'srv-ord-42', 'status': 'draft'};
        return {'status': 'posted'};
      },
    );

    await tester.pumpWidget(EimpsMobileApp(apiClient: client));

    // Starts PENDING_ACTIVATION
    expect(find.textContaining('PENDING_ACTIVATION'), findsOneWidget);

    // Simulate Merchant Activation -> unlocks POS Camera tab
    await tester.tap(find.text('Simulate Merchant Activation'));
    await tester.pumpAndSettle();

    expect(find.text('Capture SMS Voucher'), findsOneWidget);
    await tester.tap(find.text('Capture SMS Voucher'));
    await tester.pumpAndSettle();

    // Prompts Cashier to register item(s) when order has empty lines
    expect(find.text('Action Required: Register Order Item(s)'), findsOneWidget);

    // Register item -> prompt clears and total updates with VAT
    await tester.tap(find.text('+ Yirgacheffe Coffee 500g'));
    await tester.pumpAndSettle();

    expect(find.text('Action Required: Register Order Item(s)'), findsNothing);
    expect(find.text('ETB 552.00'), findsOneWidget); // 480 + 15% VAT (72) = 552.00

    // Tap Confirm & Post Sale -> binds real server order ID across createOrder, receipt, lines, and confirm
    await tester.scrollUntilVisible(find.text('Confirm & Post Sale'), 200);
    await tester.tap(find.text('Confirm & Post Sale'));
    await tester.pumpAndSettle();

    expect(ops.map((o) => o.path).toList(), [
      '/api/v1/sales',
      '/api/v1/sales/srv-ord-42/receipt',
      '/api/v1/sales/srv-ord-42/lines',
      '/api/v1/sales/srv-ord-42/confirm',
    ]);
    expect(ops.every((o) => o.idempotencyKey.isNotEmpty), true);
    expect(find.textContaining('Sale Posted'), findsOneWidget);
  });

  test('INV-7 & Idempotency: EimpsApiClient queues on network failure and flushes with Idempotency-Key', () async {
    var online = false;
    final seenKeys = <String>[];

    final client = EimpsApiClient(
      baseUrl: 'http://localhost:8080',
      actorId: 'cashier-selam',
      actorRole: 'CASHIER',
      transport: (op) async {
        if (!online) throw const SocketException('Network unreachable');
        seenKeys.add(op.idempotencyKey);
        return {'id': 'ord-1', 'status': 'draft'};
      },
    );

    final queued = await client.createOrder(shopId: 'shop-bole-01', idempotencyKey: 'idem-mob-1');
    expect(queued['queuedOffline'], true);
    expect(client.offlineQueue.length, 1);

    online = true;
    final flushed = await client.flushOfflineQueue();
    expect(flushed, 1);
    expect(client.offlineQueue.isEmpty, true);
    expect(seenKeys, ['idem-mob-1']);
  });

  testWidgets('AC-CSH-01 & AC-SALE-03: Register to Merchant, Cashier Sign In stores Bearer token, and Fees/Tips chips call PATCH fees-tips', (tester) async {
    final ops = <PendingSyncOperation>[];
    final client = EimpsApiClient(
      baseUrl: 'http://localhost:8080',
      actorId: 'cashier-selam',
      actorRole: 'CASHIER',
      transport: (op) async {
        ops.add(op);
        if (op.path == '/api/v1/auth/login') {
          return {'token': 'jwt-cashier-123'};
        }
        if (op.path == '/api/v1/sales') {
          return {'id': 'srv-ord-77', 'status': 'draft'};
        }
        return {'ok': true};
      },
    );

    await tester.pumpWidget(EimpsMobileApp(apiClient: client));

    await tester.tap(find.text('Register to Merchant'));
    await tester.pumpAndSettle();
    expect(ops.last.path, '/api/v1/cashiers/register');
    expect(ops.last.body['merchantCodeOrId'], 'ADDIS01');
    expect((ops.last.body['pin'] as String).length >= 4, true);

    await tester.tap(find.text('Cashier Sign In'));
    await tester.pumpAndSettle();
    expect(ops.last.path, '/api/v1/auth/login');
    expect(client.authToken, 'jwt-cashier-123');

    await tester.tap(find.text('Simulate Merchant Activation'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Scan COF-YIRG-500'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('+ Service Fee 20 ETB'), 200);
    await tester.tap(find.text('+ Service Fee 20 ETB'));
    await tester.pumpAndSettle();
    expect(ops.last.method, 'PATCH');
    expect(ops.last.path, '/api/v1/sales/srv-ord-77/fees-tips');
    expect(ops.last.body['serviceFeeEtb'], 20.0);

    await tester.tap(find.text('+ Tip 50 ETB'));
    await tester.pumpAndSettle();
    expect(ops.last.method, 'PATCH');
    expect(ops.last.path, '/api/v1/sales/srv-ord-77/fees-tips');
    expect(ops.last.body['tipEtb'], 50.0);
    // 480 + 72 item VAT + 20 fee + 3 serviceFeeVat (15%) + 50 tip = ETB 625.00 (matches server SaleService)
    expect(find.text('ETB 625.00'), findsOneWidget);
  });

  testWidgets('AUD-S8-003: CashierRegisterScreen handles login failure inline without crashing', (tester) async {
    final failClient = EimpsApiClient(
      baseUrl: 'http://localhost:8080',
      actorId: 'cashier-selam',
      actorRole: 'CASHIER',
      transport: (_) async => throw const HttpException('HTTP 401: INVALID_CREDENTIALS'),
    );

    await tester.pumpWidget(EimpsMobileApp(apiClient: failClient));
    await tester.tap(find.text('Cashier Sign In'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Sign-in failed:'), findsOneWidget);
  });
}
