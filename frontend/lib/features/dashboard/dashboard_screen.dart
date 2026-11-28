import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/ui_kit.dart';

class DashboardScreen extends ConsumerStatefulWidget {
  const DashboardScreen({super.key});

  @override
  ConsumerState<DashboardScreen> createState() => _DashboardScreenState();
}

class _DashboardScreenState extends ConsumerState<DashboardScreen> {
  bool _loading = true;
  Map<String, dynamic> _data = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await ref.read(apiClientProvider).get('/dashboard/summary');
      if (mounted) setState(() { _data = res; _loading = false; });
    } catch (e) {
      if (mounted) {
        setState(() => _loading = false);
        showAppSnack(context, e.toString(), isError: true);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final kpis = (_data['kpis'] as Map<String, dynamic>?) ?? {};
    final funnel = ((_data['admissionFunnel'] as List?) ?? []).cast<Map<String, dynamic>>();
    final stuAtt = (kpis['studentAttendanceToday'] as Map<String, dynamic>?) ?? {};
    final empAtt = (kpis['employeeAttendanceToday'] as Map<String, dynamic>?) ?? {};

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        children: [
          SectionHeader(
            title: '${auth.effectiveTitle} Overview',
            subtitle:
                '${auth.activeOrg?.name ?? ''} • ${auth.vocab.institutionBadge} Mode • Session ${auth.activeSessionName}',
            actions: [
              OutlinedButton.icon(onPressed: _load, icon: const Icon(Icons.refresh, size: 18), label: const Text('Refresh')),
              if (auth.user?.canManageStudents == true)
                FilledButton.icon(
                  onPressed: () => context.go('/students'),
                  icon: const Icon(Icons.person_add_alt_1, size: 18),
                  label: const Text('Students'),
                ),
            ],
          ),
          const SizedBox(height: 18),
          if (_loading)
            const Center(child: Padding(padding: EdgeInsets.all(40), child: CircularProgressIndicator()))
          else ...[
            LayoutBuilder(
              builder: (_, constraints) {
                final cols = constraints.maxWidth > 1100 ? 4 : (constraints.maxWidth > 680 ? 2 : 1);
                const spacing = 12.0;
                final cardWidth = (constraints.maxWidth - spacing * (cols - 1)) / cols;
                return Wrap(
                  spacing: spacing,
                  runSpacing: spacing,
                  children: [
                    SizedBox(
                      width: cardWidth,
                      child: KpiCard(
                        title: 'Active Students',
                        value: '${kpis['activeStudents'] ?? 0}',
                        subtitle: '${kpis['openInquiries'] ?? 0} open inquiries',
                        icon: Icons.school_outlined,
                      ),
                    ),
                    SizedBox(
                      width: cardWidth,
                      child: KpiCard(
                        title: 'Active Staff & ${auth.vocab.teachersPlural}',
                        value: '${kpis['activeEmployees'] ?? 0}',
                        subtitle: '${kpis['pendingLeaves'] ?? 0} pending leaves',
                        icon: Icons.badge_outlined,
                        color: const Color(0xFF0F766E),
                      ),
                    ),
                    SizedBox(
                      width: cardWidth,
                      child: KpiCard(
                        title: 'Fees Collected',
                        value: formatCurrency(kpis['feeCollected'] as num?),
                        subtitle: 'Pending: ${formatCurrency(kpis['feePending'] as num?)}',
                        icon: Icons.payments_outlined,
                        color: const Color(0xFF15803D),
                      ),
                    ),
                    SizedBox(
                      width: cardWidth,
                      child: KpiCard(
                        title: 'Pending Doc Verifications',
                        value: '${kpis['pendingDocuments'] ?? 0}',
                        subtitle: 'Today Att: ${stuAtt['present'] ?? 0}/${stuAtt['marked'] ?? 0} Stu • ${empAtt['present'] ?? 0}/${empAtt['marked'] ?? 0} Staff',
                        icon: Icons.folder_copy_outlined,
                        color: const Color(0xFFB45309),
                      ),
                    ),
                  ],
                );
              },
            ),
            const SizedBox(height: 20),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('Admissions Funnel', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                        TextButton(onPressed: () => context.go('/admissions'), child: const Text('Open CRM')),
                      ],
                    ),
                    const Divider(),
                    if (funnel.isEmpty)
                      const Padding(padding: EdgeInsets.all(16), child: Text('No admission inquiries yet.'))
                    else
                      ...funnel.map(
                        (f) => ListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          title: StatusBadge('${f['stage']}'),
                          trailing: Text('${f['cnt']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
