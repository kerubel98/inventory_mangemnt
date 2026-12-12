import 'package:flutter/material.dart';
import '../../core/theme/eimps_theme.dart';
import '../../domain/pos_models.dart';

class CashierRegisterScreen extends StatelessWidget {
  final CashierMembershipStatus status;
  final String merchantCode;
  final VoidCallback onRegister;
  final VoidCallback onMerchantApproveDemo;

  const CashierRegisterScreen({
    super.key,
    required this.status,
    required this.merchantCode,
    required this.onRegister,
    required this.onMerchantApproveDemo,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Cashier Onboarding',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              Text('Target Merchant: $merchantCode (Addis Merkato Mart)'),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(12),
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
              const SizedBox(height: 16),
              FilledButton(
                onPressed: onRegister,
                child: const Text('Register to Merchant'),
              ),
              const SizedBox(height: 10),
              OutlinedButton(
                onPressed: onMerchantApproveDemo,
                child: const Text('Simulate Merchant Activation'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
