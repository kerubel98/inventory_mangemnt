import 'package:flutter/material.dart';

/// EIMPS Flutter Theme — Derived strictly from the approved 6-color palette:
/// #99CDD8 (Sky Blue), #DAEBE3 (Pale Mint), #FDE8D3 (Warm Peach Cream),
/// #F3C3B2 (Dusty Coral), #CFD6C4 (Soft Sage Grey), #657166 (Deep Olive Charcoal).
class EimpsTheme {
  EimpsTheme._();

  static const Color skyBlue = Color(0xFF99CDD8);
  static const Color paleMint = Color(0xFFDAEBE3);
  static const Color peachCream = Color(0xFFFDE8D3);
  static const Color dustyCoral = Color(0xFFF3C3B2);
  static const Color sageGrey = Color(0xFFCFD6C4);
  static const Color oliveCharcoal = Color(0xFF657166);

  static ThemeData light() {
    const scheme = ColorScheme.light(
      primary: oliveCharcoal,
      onPrimary: Colors.white,
      secondary: skyBlue,
      onSecondary: Color(0xFF1A2527),
      surface: Colors.white,
      onSurface: Color(0xFF242E25),
      surfaceContainerLowest: paleMint,
      surfaceContainerLow: peachCream,
      outlineVariant: sageGrey,
      error: Color(0xFFB33A2E),
    );
    return ThemeData(
      useMaterial3: true,
      colorScheme: scheme,
      scaffoldBackgroundColor: paleMint,
      cardTheme: CardThemeData(
        color: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: sageGrey),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        ),
      ),
    );
  }

  static const TextStyle moneyStyle = TextStyle(
    fontFeatures: [FontFeature.tabularFigures()],
    fontWeight: FontWeight.w700,
  );
}
