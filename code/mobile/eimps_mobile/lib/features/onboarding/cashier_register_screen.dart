import 'package:flutter/material.dart';
import '../../core/network/eimps_api_client.dart';
import '../../core/theme/eimps_theme.dart';
import '../../domain/pos_models.dart';

class CashierRegisterScreen extends StatefulWidget {
  final CashierMembershipStatus status;
  final String merchantCode;
  final VoidCallback onRegister;
  final VoidCallback onMerchantApproveDemo;
  final EimpsApiClient? apiClient;
  final String shopId;
  final String fullName;
  final String phone;
  final String pin;
  final VoidCallback? onSignedIn;

  const CashierRegisterScreen({
    super.key,
    required this.status,
    required this.merchantCode,
    required this.onRegister,
    required this.onMerchantApproveDemo,
    this.apiClient,
    this.shopId = 'shop-bole-01',
    this.fullName = 'Selamawit Bekele',
    this.phone = '+251922334455',
    this.pin = 'cashier-1234',
    this.onSignedIn,
  });

  @override
  State<CashierRegisterScreen> createState() => _CashierRegisterScreenState();
}

class _CashierRegisterScreenState extends State<CashierRegisterScreen> {
  String? _statusMessage;
  late final TextEditingController _merchantCtrl;
  late final TextEditingController _nameCtrl;
  late final TextEditingController _phoneCtrl;
  late final TextEditingController _pinCtrl;

  @override
  void initState() {
    super.initState();
    _merchantCtrl = TextEditingController(text: widget.merchantCode);
    _nameCtrl = TextEditingController(text: widget.fullName);
    _phoneCtrl = TextEditingController(text: widget.phone);
    _pinCtrl = TextEditingController(text: widget.pin);
  }

  @override
  void dispose() {
    _merchantCtrl.dispose();
    _nameCtrl.dispose();
    _phoneCtrl.dispose();
    _pinCtrl.dispose();
    super.dispose();
  }

  Future<void> _handleRegister() async {
    widget.onRegister();
    if (widget.apiClient != null) {
      try {
        await widget.apiClient!.registerCashier(
          merchantCodeOrId: _merchantCtrl.text.trim(),
          shopId: widget.shopId,
          fullName: _nameCtrl.text.trim(),
          phone: _phoneCtrl.text.trim(),
          pin: _pinCtrl.text.trim(),
        );
        if (mounted) {
          setState(() => _statusMessage = 'Registration submitted (PENDING_ACTIVATION)');
        }
      } catch (err) {
        if (mounted) {
          setState(() => _statusMessage = 'Registration failed: $err');
        }
      }
    }
  }

  Future<void> _handleSignIn() async {
    final pin = _pinCtrl.text.trim();
    if (pin.length < 4) {
      setState(() => _statusMessage = 'Enter a PIN with at least 4 characters');
      return;
    }
    if (widget.apiClient != null) {
      try {
        await widget.apiClient!.loginCashier(pin: pin);
        if (mounted) {
          setState(() => _statusMessage = 'Cashier authenticated (Bearer token stored)');
        }
      } catch (err) {
        if (mounted) {
          setState(() => _statusMessage = 'Sign-in failed: $err');
        }
        return;
      }
    }
    widget.onSignedIn?.call();
  }

  @override
  Widget build(BuildContext context) {
    final status = widget.status;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(12),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Cashier Onboarding',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 4),
              Text('Target Merchant: ${_merchantCtrl.text} (Addis Merkato Mart)'),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _merchantCtrl,
                      decoration: const InputDecoration(labelText: 'Merchant Code', border: OutlineInputBorder(), isDense: true),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextField(
                      controller: _pinCtrl,
                      obscureText: true,
                      decoration: const InputDecoration(labelText: 'Cashier PIN', border: OutlineInputBorder(), isDense: true),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _nameCtrl,
                      decoration: const InputDecoration(labelText: 'Full Name', border: OutlineInputBorder(), isDense: true),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: TextField(
                      controller: _phoneCtrl,
                      decoration: const InputDecoration(labelText: 'Phone (+251)', border: OutlineInputBorder(), isDense: true),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: status == CashierMembershipStatus.active
                      ? EimpsTheme.paleMint
                      : status == CashierMembershipStatus.pendingActivation
                          ? EimpsTheme.peachCream
                          : EimpsTheme.dustyCoral,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  status == CashierMembershipStatus.active
                      ? 'Status: ACTIVE — POS & Camera Unlocked'
                      : status == CashierMembershipStatus.pendingActivation
                          ? 'Status: PENDING_ACTIVATION — Waiting for Merchant Approval'
                          : 'Status: DEACTIVATED — Blocked by Merchant',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
              if (_statusMessage != null) ...[
                const SizedBox(height: 8),
                Text(_statusMessage!, style: const TextStyle(fontSize: 12)),
              ],
              const SizedBox(height: 10),
              FilledButton(
                onPressed: _handleRegister,
                child: const Text('Register to Merchant'),
              ),
              const SizedBox(height: 6),
              OutlinedButton(
                onPressed: _handleSignIn,
                child: const Text('Cashier Sign In'),
              ),
              const SizedBox(height: 6),
              OutlinedButton(
                onPressed: widget.onMerchantApproveDemo,
                child: const Text('Simulate Merchant Activation'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
