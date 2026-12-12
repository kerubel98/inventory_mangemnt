import 'package:flutter/material.dart';

/// EIMPS Flutter Design System — Derived from the 60-30-10 Color Formula.
/// Shareable across Seller/Cashier Mode and Merchant/Owner Mode.
class EimpsTheme {
  EimpsTheme._();

  static const _emeraldLight = Color(0xFF059669);
  static const _emeraldDark = Color(0xFF10B981);

  static const _amberLight = Color(0xFFB45309);
  static const _amberDark = Color(0xFFFBBF24);

  static const _crimsonLight = Color(0xFFDC2626);
  static const _crimsonDark = Color(0xFFF87171);

  static const _indigoLight = Color(0xFF4F46E5);
  static const _indigoDark = Color(0xFF818CF8);

  static ThemeData light() {
    const scheme = ColorScheme.light(
      primary: _emeraldLight,
      onPrimary: Colors.white,
      secondary: _amberLight,
      onSecondary: Colors.white,
      surface: Color(0xFFFFFFFF),
      onSurface: Color(0xFF0F172A),
      surfaceContainerLowest: Color(0xFFF8FAFC), // 60% canvas
      surfaceContainerLow: Color(0xFFF1F5F9),    // 30% elevated
      outlineVariant: Color(0xFFCBD5E1),
      error: _crimsonLight,
    );
    return _baseTheme(scheme, const EimpsStatusColors(
      verified: Color(0xFF047857),
      flagged: _amberLight,
      rejected: _crimsonLight,
      outage: _indigoLight,
    ));
  }

  static ThemeData dark() {
    const scheme = ColorScheme.dark(
      primary: _emeraldDark,
      onPrimary: Color(0xFF042F2E),
      secondary: _amberDark,
      onSecondary: Color(0xFF1E1B4B),
      surface: Color(0xFF111927),
      onSurface: Color(0xFFF1F5F9),
      surfaceContainerLowest: Color(0xFF0B111A), // 60% canvas
      surfaceContainerLow: Color(0xFF182234),    // 30% elevated
      outlineVariant: Color(0xFF263449),
      error: _crimsonDark,
    );
    return _baseTheme(scheme, const EimpsStatusColors(
      verified: Color(0xFF34D399),
      flagged: _amberDark,
      rejected: _crimsonDark,
      outage: _indigoDark,
    ));
  }

  static ThemeData _baseTheme(ColorScheme scheme, EimpsStatusColors status) {
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: scheme.surfaceContainerLowest,
      cardTheme: CardThemeData(
        color: scheme.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: scheme.outlineVariant),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48), // POS touch target >= 48dp
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
          textStyle: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
        ),
      ),
      textTheme: const TextTheme(
        headlineMedium: TextStyle(fontWeight: FontWeight.w700, letterSpacing: -0.4),
        titleMedium: TextStyle(fontWeight: FontWeight.w600),
      ),
      extensions: [status],
    );
  }

  /// Tabular numeric style for ETB currency, VAT, and FT transaction references.
  static const TextStyle moneyStyle = TextStyle(
    fontFeatures: [FontFeature.tabularFigures()],
    fontWeight: FontWeight.w700,
    letterSpacing: -0.2,
  );
}

@immutable
class EimpsStatusColors extends ThemeExtension<EimpsStatusColors> {
  final Color verified;
  final Color flagged;
  final Color rejected;
  final Color outage;

  const EimpsStatusColors({
    required this.verified,
    required this.flagged,
    required this.rejected,
    required this.outage,
  });

  @override
  EimpsStatusColors copyWith({
    Color? verified,
    Color? flagged,
    Color? rejected,
    Color? outage,
  }) => EimpsStatusColors(
        verified: verified ?? this.verified,
        flagged: flagged ?? this.flagged,
        rejected: rejected ?? this.rejected,
        outage: outage ?? this.outage,
      );

  @override
  EimpsStatusColors lerp(ThemeExtension<EimpsStatusColors>? other, double t) {
    if (other is! EimpsStatusColors) return this;
    return EimpsStatusColors(
      verified: Color.lerp(verified, other.verified, t)!,
      flagged: Color.lerp(flagged, other.flagged, t)!,
      rejected: Color.lerp(rejected, other.rejected, t)!,
      outage: Color.lerp(outage, other.outage, t)!,
    );
  }
}
