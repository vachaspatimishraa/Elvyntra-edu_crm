import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/auth/auth_provider.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_theme.dart';
import 'core/theme/theme_provider.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ProviderScope(child: EduCrmApp()));
}

class EduCrmApp extends ConsumerWidget {
  const EduCrmApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    final router = ref.watch(routerProvider);
    final themeMode = ref.watch(themeModeProvider);

    return MaterialApp.router(
      debugShowCheckedModeBanner: false,
      title: auth.effectiveTitle,
      theme: AppTheme.build(
        primary: auth.effectivePrimaryColor,
        accent: auth.effectiveAccentColor,
        brightness: Brightness.light,
      ),
      darkTheme: AppTheme.build(
        primary: auth.effectivePrimaryColor,
        accent: auth.effectiveAccentColor,
        brightness: Brightness.dark,
      ),
      themeMode: themeMode,
      routerConfig: router,
      builder: (context, child) {
        if (!auth.initialized) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }
        return child ?? const SizedBox.shrink();
      },
    );
  }
}
