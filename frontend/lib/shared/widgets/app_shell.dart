import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/auth/auth_models.dart';
import '../../core/auth/auth_provider.dart';
import 'ui_kit.dart';

class NavDestination {
  final String route;
  final String label;
  final IconData icon;
  final bool Function(UserModel user) visibleFor;

  const NavDestination({
    required this.route,
    required this.label,
    required this.icon,
    required this.visibleFor,
  });
}

class AppShell extends ConsumerWidget {
  final Widget child;
  final String currentLocation;

  const AppShell({
    super.key,
    required this.child,
    required this.currentLocation,
  });

  List<NavDestination> _destinations(AuthState auth) => [
        NavDestination(route: '/dashboard', label: 'Dashboard', icon: Icons.dashboard_outlined, visibleFor: (_) => true),
        NavDestination(
          route: '/leads',
          label: 'Leads CRM',
          icon: Icons.phone_in_talk_outlined,
          visibleFor: (u) => u.canViewLeads,
        ),
        NavDestination(
          route: '/admissions',
          label: 'Admissions',
          icon: Icons.how_to_reg_outlined,
          visibleFor: (u) => u.canViewAdmissions,
        ),
        NavDestination(
          route: '/academics',
          label: auth.vocab.programsPlural,
          icon: Icons.school_outlined,
          visibleFor: (u) => u.canViewAcademics,
        ),
        NavDestination(
          route: '/students',
          label: 'Students & Docs',
          icon: Icons.people_outline,
          visibleFor: (u) => u.canViewStudents,
        ),
        NavDestination(
          route: '/fees',
          label: 'Fees & Receipts',
          icon: Icons.payments_outlined,
          visibleFor: (u) => u.canManageFees,
        ),
        NavDestination(
          route: '/employees',
          label: 'Employees & Docs',
          icon: Icons.badge_outlined,
          visibleFor: (u) => u.canViewEmployees,
        ),
        NavDestination(
          route: '/attendance',
          label: 'Attendance',
          icon: Icons.fact_check_outlined,
          visibleFor: (u) => u.canViewEmployeeAttendance,
        ),
        NavDestination(
          route: '/hr',
          label: 'Leaves & Payroll',
          icon: Icons.account_balance_wallet_outlined,
          visibleFor: (u) => u.canAccessHrScreen,
        ),
        NavDestination(
          route: '/exams',
          label: 'Exams & Certificates',
          icon: Icons.workspace_premium_outlined,
          visibleFor: (u) => u.canAccessExamsScreen,
        ),
        NavDestination(
          route: '/users-access',
          label: 'Users & Access',
          icon: Icons.admin_panel_settings_outlined,
          visibleFor: (u) => u.canManageUsers,
        ),
        NavDestination(
          route: '/organizations',
          label: 'Org & Branding',
          icon: Icons.business_outlined,
          visibleFor: (u) => u.canManageOrgs,
        ),
      ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authProvider);
    final user = auth.user;
    if (user == null) return child;

    final navItems = _destinations(auth).where((d) => d.visibleFor(user)).toList();
    final width = MediaQuery.sizeOf(context).width;
    final isWide = width >= 960;

    Widget navSidebar({bool inDrawer = false}) {
      return Material(
        color: Theme.of(context).colorScheme.surface,
        child: SizedBox(
          width: 262,
          child: Column(
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 14),
              decoration: BoxDecoration(
                border: Border(bottom: BorderSide(color: Theme.of(context).dividerColor)),
              ),
              child: Row(
                children: [
                  BrandLogoAvatar(networkLogoUrl: auth.activeOrg?.logoUrl, size: 42),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          auth.effectiveTitle,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          '${auth.vocab.institutionBadge} • ${auth.activeSessionName}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(
                                color: Theme.of(context).colorScheme.onSurfaceVariant,
                              ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                children: navItems.map((item) {
                  final selected = currentLocation.startsWith(item.route);
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: ListTile(
                      dense: true,
                      selected: selected,
                      selectedTileColor: Theme.of(context).colorScheme.primaryContainer.withValues(alpha: 0.55),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                      leading: Icon(
                        item.icon,
                        color: selected ? Theme.of(context).colorScheme.primary : null,
                      ),
                      title: Text(
                        item.label,
                        style: TextStyle(fontWeight: selected ? FontWeight.w700 : FontWeight.w500),
                      ),
                      onTap: () {
                        if (inDrawer) Navigator.pop(context);
                        context.go(item.route);
                      },
                    ),
                  );
                }).toList(),
              ),
            ),
            if (auth.shouldShowVendorFooter)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                decoration: BoxDecoration(
                  border: Border(top: BorderSide(color: Theme.of(context).dividerColor)),
                ),
                child: Text(
                  auth.vendor.poweredByText,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: Theme.of(context).colorScheme.onSurfaceVariant,
                      ),
                ),
              ),
          ],
        ),
      ),
      );
    }

    return Scaffold(
      drawer: isWide ? null : Drawer(child: navSidebar(inDrawer: true)),
      appBar: AppBar(
        automaticallyImplyLeading: !isWide,
        title: Row(
          children: [
            if (isWide) ...[
              Text(auth.activeOrg?.name ?? auth.effectiveTitle,
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
              const SizedBox(width: 10),
              StatusBadge(auth.vocab.institutionBadge),
            ] else
              Text(auth.effectiveTitle, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
          ],
        ),
        actions: [
          if (user.isSuperAdmin && auth.organizations.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  value: auth.activeOrg?.id,
                  items: auth.organizations
                      .map((o) => DropdownMenuItem(value: o.id, child: Text('${o.code} — ${o.crmTitle}')))
                      .toList(),
                  onChanged: (val) {
                    if (val != null) {
                      ref.read(authProvider.notifier).switchOrganization(val);
                    }
                  },
                ),
              ),
            ),
          const SizedBox(width: 8),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: Chip(
              avatar: const Icon(Icons.person_outline, size: 16),
              label: Text('${user.fullName} (${user.role.replaceAll('_', ' ')})'),
            ),
          ),
          IconButton(
            tooltip: 'Sign Out',
            onPressed: () => ref.read(authProvider.notifier).logout(),
            icon: const Icon(Icons.logout),
          ),
          const SizedBox(width: 6),
        ],
      ),
      body: Row(
        children: [
          if (isWide) ...[
            navSidebar(),
            const VerticalDivider(width: 1),
          ],
          Expanded(
            child: SafeArea(
              top: false,
              child: Padding(
                padding: EdgeInsets.all(isWide ? 22 : 14),
                child: child,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
