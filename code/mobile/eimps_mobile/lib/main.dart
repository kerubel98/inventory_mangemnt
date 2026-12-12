import 'package:flutter/material.dart';
import 'core/network/eimps_api_client.dart';
import 'core/theme/eimps_theme.dart';
import 'domain/pos_models.dart';
import 'features/onboarding/cashier_register_screen.dart';
import 'features/pos/unified_camera_pos_screen.dart';

void main() {
  runApp(const EimpsMobileApp());
}

class EimpsMobileApp extends StatefulWidget {
  final EimpsApiClient? apiClient;
  const EimpsMobileApp({super.key, this.apiClient});

  @override
  State<EimpsMobileApp> createState() => _EimpsMobileAppState();
}

class _EimpsMobileAppState extends State<EimpsMobileApp> {
  int _tab = 0;
  CashierMembershipStatus _status = CashierMembershipStatus.pendingActivation;
  final OrderDraft _order = OrderDraft();

  final List<CatalogItem> _catalog = [
    CatalogItem(
      id: 'item-coffee-500',
      sku: 'COF-YIRG-500',
      name: 'Yirgacheffe Coffee 500g',
      shelfCode: 'B-02-1',
      price: Money.fromEtb(480),
      qrPayload: 'INV1|m-addis-01|item-coffee-500|demo',
    ),
    CatalogItem(
      id: 'item-teff-5kg',
      sku: 'TEF-MAG-5KG',
      name: 'Magna Teff Flour 5kg',
      shelfCode: 'A-01-3',
      price: Money.fromEtb(770),
      qrPayload: 'INV1|m-addis-01|item-teff-5kg|demo',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'EIMPS Seller POS',
      theme: EimpsTheme.light(),
      home: Scaffold(
        appBar: AppBar(title: const Text('EIMPS Mobile')),
        body: _tab == 0
            ? CashierRegisterScreen(
                status: _status,
                merchantCode: 'ADDIS01',
                apiClient: widget.apiClient,
                onRegister: () => setState(() => _status = CashierMembershipStatus.pendingActivation),
                onMerchantApproveDemo: () => setState(() {
                  _status = CashierMembershipStatus.active;
                  _tab = 1;
                }),
              )
            : UnifiedCameraPosScreen(
                cashierStatus: _status,
                order: _order,
                catalog: _catalog,
                onOrderChanged: () => setState(() {}),
                apiClient: widget.apiClient,
              ),
        bottomNavigationBar: NavigationBar(
          selectedIndex: _tab,
          onDestinationSelected: (i) => setState(() => _tab = i),
          destinations: const [
            NavigationDestination(icon: Icon(Icons.verified_user_outlined), label: 'Onboarding'),
            NavigationDestination(icon: Icon(Icons.qr_code_scanner), label: 'POS Camera'),
          ],
        ),
      ),
    );
  }
}
