import 'brand_config.g.dart';

class AppConfig {
  AppConfig._();

  static const String apiBaseUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'http://localhost:4000/api/v1',
  );

  static const String defaultOrgCode = String.fromEnvironment(
    'DEFAULT_ORG_CODE',
    defaultValue: BrandConfig.defaultOrgCode,
  );

  static const String overrideAppTitle = String.fromEnvironment(
    'APP_TITLE',
    defaultValue: '',
  );

  static String get baseAppName =>
      overrideAppTitle.isNotEmpty ? overrideAppTitle : BrandConfig.appName;

  static String get apiOrigin {
    final idx = apiBaseUrl.indexOf('/api/');
    return idx > 0 ? apiBaseUrl.substring(0, idx) : apiBaseUrl;
  }

  static String resolveUrl(String? maybeRelative) {
    if (maybeRelative == null || maybeRelative.isEmpty) return '';
    if (maybeRelative.startsWith('http://') || maybeRelative.startsWith('https://')) {
      return maybeRelative;
    }
    return '$apiOrigin${maybeRelative.startsWith('/') ? '' : '/'}$maybeRelative';
  }
}
