import 'dart:convert';
import 'dart:io';

class PendingSyncOperation {
  final String method;
  final String path;
  final Map<String, dynamic> body;
  final String idempotencyKey;

  const PendingSyncOperation({
    required this.method,
    required this.path,
    required this.body,
    required this.idempotencyKey,
  });
}

typedef ApiTransport = Future<Map<String, dynamic>> Function(PendingSyncOperation op);

/// Offline-resilient HTTP client for EIMPS Flutter Seller & Merchant App.
/// Enforces Idempotency-Key on all state mutations and queues requests on network drop.
class EimpsApiClient {
  final String baseUrl;
  final String actorId;
  final String actorRole;
  final String deviceId;
  String? authToken;
  final ApiTransport? _customTransport;
  final List<PendingSyncOperation> offlineQueue = [];

  EimpsApiClient({
    required this.baseUrl,
    required this.actorId,
    required this.actorRole,
    this.deviceId = 'FLUTTER-POS-01',
    this.authToken,
    ApiTransport? transport,
  }) : _customTransport = transport;

  Future<Map<String, dynamic>> registerCashier({
    required String merchantCodeOrId,
    required String shopId,
    required String fullName,
    required String phone,
    String? pin,
  }) {
    return _sendJson(
      method: 'POST',
      path: '/api/v1/cashiers/register',
      body: {
        'merchantCodeOrId': merchantCodeOrId,
        'shopId': shopId,
        'cashierUserId': actorId,
        'fullName': fullName,
        'phone': phone,
        'deviceId': deviceId,
        if (pin != null && pin.isNotEmpty) 'pin': pin,
      },
      idempotencyKey: 'reg-$actorId-$deviceId',
    );
  }

  /// Authenticates the registered Cashier against POST /api/v1/auth/login and stores the Bearer token.
  Future<Map<String, dynamic>> loginCashier({required String pin}) async {
    final res = await _sendJson(
      method: 'POST',
      path: '/api/v1/auth/login',
      body: {
        'userId': actorId,
        'role': actorRole,
        'password': pin,
        'deviceId': deviceId,
      },
      idempotencyKey: 'login-$actorId-$deviceId',
    );
    final token = res['token'] as String?;
    if (token != null && token.isNotEmpty) {
      authToken = token;
    }
    return res;
  }

  Future<Map<String, dynamic>> createOrder({
    required String shopId,
    required String idempotencyKey,
    String? customerName,
    String? customerPhone,
  }) {
    return _sendJson(
      method: 'POST',
      path: '/api/v1/sales',
      body: {
        'shopId': shopId,
        'customerName': customerName,
        'customerPhone': customerPhone,
        'idempotencyKey': idempotencyKey,
      },
      idempotencyKey: idempotencyKey,
    );
  }

  Future<Map<String, dynamic>> submitReceiptOrSms({
    required String saleId,
    required List<int> imageBytes,
    required String captureMode,
    required String rawOcrText,
    required String idempotencyKey,
  }) {
    return _sendJson(
      method: 'POST',
      path: '/api/v1/sales/$saleId/receipt',
      body: {
        'imageBase64': base64Encode(imageBytes),
        'captureMode': captureMode,
        'rawOcrText': rawOcrText,
        'ocrConfidence': 0.94,
      },
      idempotencyKey: idempotencyKey,
    );
  }

  Future<Map<String, dynamic>> addOrderItem({
    required String saleId,
    required String itemId,
    required int quantity,
    required String idempotencyKey,
  }) {
    return _sendJson(
      method: 'POST',
      path: '/api/v1/sales/$saleId/lines',
      body: {'itemId': itemId, 'quantity': quantity},
      idempotencyKey: idempotencyKey,
    );
  }

  /// Persists Cashier-configured service fee and staff tip on a draft/reconciled sale.
  Future<Map<String, dynamic>> updateFeesAndTip({
    required String saleId,
    double? serviceFeeEtb,
    double? tipEtb,
    required String idempotencyKey,
  }) {
    return _sendJson(
      method: 'PATCH',
      path: '/api/v1/sales/$saleId/fees-tips',
      body: {
        if (serviceFeeEtb != null) 'serviceFeeEtb': serviceFeeEtb,
        if (tipEtb != null) 'tipEtb': tipEtb,
      },
      idempotencyKey: idempotencyKey,
    );
  }

  Future<Map<String, dynamic>> confirmSale({
    required String saleId,
    required String idempotencyKey,
  }) {
    return _sendJson(
      method: 'POST',
      path: '/api/v1/sales/$saleId/confirm',
      body: {},
      idempotencyKey: idempotencyKey,
    );
  }

  /// Drains queued offline operations sequentially using original idempotencyKeys.
  Future<int> flushOfflineQueue() async {
    var flushed = 0;
    while (offlineQueue.isNotEmpty) {
      final op = offlineQueue.first;
      await _sendHttpOnce(op);
      offlineQueue.removeAt(0);
      flushed += 1;
    }
    return flushed;
  }

  Future<Map<String, dynamic>> _sendJson({
    required String method,
    required String path,
    required Map<String, dynamic> body,
    required String idempotencyKey,
  }) async {
    final op = PendingSyncOperation(
      method: method,
      path: path,
      body: body,
      idempotencyKey: idempotencyKey,
    );
    try {
      return await _sendHttpOnce(op);
    } on SocketException {
      offlineQueue.add(op);
      return {'queuedOffline': true, 'idempotencyKey': idempotencyKey};
    }
  }

  Future<Map<String, dynamic>> _sendHttpOnce(PendingSyncOperation op) async {
    if (_customTransport != null) {
      return _customTransport(op);
    }
    final client = HttpClient()..connectionTimeout = const Duration(seconds: 3);
    try {
      final uri = Uri.parse('$baseUrl${op.path}');
      final req = await client.openUrl(op.method, uri);
      req.headers.set('Content-Type', 'application/json');
      if (authToken != null) {
        req.headers.set('Authorization', 'Bearer $authToken');
      }
      req.headers.set('X-Device-Id', deviceId);
      req.headers.set('Idempotency-Key', op.idempotencyKey);
      req.write(jsonEncode(op.body));

      final resp = await req.close();
      final text = await resp.transform(utf8.decoder).join();
      final decoded = text.isEmpty ? <String, dynamic>{} : jsonDecode(text) as Map<String, dynamic>;
      if (resp.statusCode >= 400) {
        throw HttpException('HTTP ${resp.statusCode}: ${decoded['error'] ?? text}', uri: uri);
      }
      return decoded;
    } finally {
      client.close(force: true);
    }
  }
}
