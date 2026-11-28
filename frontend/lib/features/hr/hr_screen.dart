import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/date_time_picker_fields.dart';
import '../../shared/widgets/pdf_generators.dart';
import '../../shared/widgets/ui_kit.dart';

class HrScreen extends ConsumerStatefulWidget {
  const HrScreen({super.key});

  @override
  ConsumerState<HrScreen> createState() => _HrScreenState();
}

class _HrScreenState extends ConsumerState<HrScreen> with SingleTickerProviderStateMixin {
  late TabController _tabs;
  bool _loading = true;
  List<Map<String, dynamic>> _leaves = [];
  List<Map<String, dynamic>> _leaveTypes = [];
  List<Map<String, dynamic>> _runs = [];
  List<Map<String, dynamic>> _employees = [];

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = ref.read(apiClientProvider);
    final user = ref.read(authProvider).user;
    try {
      final leavesRes = await api.get('/hr/leaves');
      final typesRes = await api.get('/hr/leave-types');
      List<Map<String, dynamic>> runs = [];
      List<Map<String, dynamic>> emps = [];
      if (user?.canViewPayroll == true) {
        final runRes = await api.get('/hr/payroll/runs');
        runs = ((runRes['items'] as List?) ?? []).cast<Map<String, dynamic>>();
      }
      if (user?.canManageHr == true) {
        final empRes = await api.get('/employees');
        emps = ((empRes['items'] as List?) ?? []).cast<Map<String, dynamic>>();
      }
      if (mounted) {
        setState(() {
          _leaves = ((leavesRes['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _leaveTypes = ((typesRes['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _runs = runs;
          _employees = emps;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _loading = false);
        showAppSnack(context, e.toString(), isError: true);
      }
    }
  }

  Future<void> _applyLeaveDialog() async {
    if (_leaveTypes.isEmpty) return;
    String ltId = '${_leaveTypes.first['id']}';
    String? empId = _employees.isNotEmpty ? '${_employees.first['id']}' : null;
    final startCtrl = TextEditingController(text: DateTime.now().toIso8601String().substring(0, 10));
    final endCtrl = TextEditingController(text: DateTime.now().toIso8601String().substring(0, 10));
    final daysCtrl = TextEditingController(text: '1');
    final reasonCtrl = TextEditingController();

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Submit Leave Request'),
          content: SizedBox(
            width: 400,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (_employees.isNotEmpty)
                  DropdownButtonFormField<String>(
                    initialValue: empId,
                    decoration: const InputDecoration(labelText: 'Employee'),
                    items: _employees.map((e) => DropdownMenuItem(value: '${e['id']}', child: Text('${e['first_name']} ${e['last_name']}'))).toList(),
                    onChanged: (v) => setS(() => empId = v),
                  ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: ltId,
                  decoration: const InputDecoration(labelText: 'Leave Type'),
                  items: _leaveTypes.map((t) => DropdownMenuItem(value: '${t['id']}', child: Text('${t['name']} (${t['is_paid'] == 1 ? 'Paid' : 'Unpaid'})'))).toList(),
                  onChanged: (v) => setS(() => ltId = v ?? ltId),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: DatePickerField(
                        controller: startCtrl,
                        labelText: 'Start Date',
                        allowClear: false,
                        onChanged: (_) {
                          final s = DateTime.tryParse(startCtrl.text.trim());
                          final e = DateTime.tryParse(endCtrl.text.trim());
                          if (s != null && e != null && !e.isBefore(s)) {
                            daysCtrl.text = '${e.difference(s).inDays + 1}';
                          }
                        },
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: DatePickerField(
                        controller: endCtrl,
                        labelText: 'End Date',
                        allowClear: false,
                        onChanged: (_) {
                          final s = DateTime.tryParse(startCtrl.text.trim());
                          final e = DateTime.tryParse(endCtrl.text.trim());
                          if (s != null && e != null && !e.isBefore(s)) {
                            daysCtrl.text = '${e.difference(s).inDays + 1}';
                          }
                        },
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(controller: daysCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Total Days')),
                const SizedBox(height: 10),
                TextField(controller: reasonCtrl, decoration: const InputDecoration(labelText: 'Reason')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                try {
                  await ref.read(apiClientProvider).post('/hr/leaves', data: {
                    'employeeId': ?empId,
                    'leaveTypeId': ltId,
                    'startDate': startCtrl.text.trim(),
                    'endDate': endCtrl.text.trim(),
                    'daysCount': num.tryParse(daysCtrl.text.trim()) ?? 1,
                    'reason': reasonCtrl.text.trim(),
                  });
                  if (ctx.mounted) Navigator.pop(ctx);
                  await _load();
                  if (mounted) showAppSnack(context, 'Leave request submitted');
                } catch (e) {
                  if (mounted) showAppSnack(context, e.toString(), isError: true);
                }
              },
              child: const Text('Submit'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _runPayrollDialog() async {
    final now = DateTime.now();
    final monthCtrl = TextEditingController(text: '${now.month}');
    final yearCtrl = TextEditingController(text: '${now.year}');

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Generate Monthly Payroll Run'),
        content: SizedBox(
          width: 360,
          child: Row(
            children: [
              Expanded(child: TextField(controller: monthCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Month (1-12)'))),
              const SizedBox(width: 10),
              Expanded(child: TextField(controller: yearCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Year'))),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              try {
                await ref.read(apiClientProvider).post('/hr/payroll/runs', data: {
                  'month': int.parse(monthCtrl.text.trim()),
                  'year': int.parse(yearCtrl.text.trim()),
                });
                if (ctx.mounted) Navigator.pop(ctx);
                await _load();
                if (mounted) showAppSnack(context, 'Payroll generated with attendance LOP sync');
              } catch (e) {
                if (mounted) showAppSnack(context, e.toString(), isError: true);
              }
            },
            child: const Text('Generate Payroll'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final canHr = auth.user?.canManageHr == true;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: 'Leaves & Monthly Payroll',
          subtitle: 'Leave requests, HR approvals, LOP calculation & PDF salary payslips',
          actions: [
            OutlinedButton.icon(onPressed: _applyLeaveDialog, icon: const Icon(Icons.event_busy), label: const Text('Apply Leave')),
            if (canHr)
              FilledButton.icon(onPressed: _runPayrollDialog, icon: const Icon(Icons.calculate_outlined), label: const Text('Run Monthly Payroll')),
          ],
        ),
        const SizedBox(height: 12),
        TabBar(
          controller: _tabs,
          tabs: const [
            Tab(text: 'Leave Requests'),
            Tab(text: 'Payroll Runs & Payslips'),
          ],
        ),
        const SizedBox(height: 12),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabs,
                  children: [
                    _leaves.isEmpty
                        ? const EmptyState(icon: Icons.event_available, message: 'No leave requests yet.')
                        : ListView.separated(
                            itemCount: _leaves.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 8),
                            itemBuilder: (_, i) {
                              final l = _leaves[i];
                              final status = '${l['status']}';
                              return Card(
                                child: ListTile(
                                  title: Text('${l['employee_name']} • ${l['leave_type_name']} (${l['days_count']}d)'),
                                  subtitle: Text('${l['start_date']} to ${l['end_date']} • ${l['reason']}'),
                                  trailing: Wrap(
                                    spacing: 8,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    children: [
                                      StatusBadge(status),
                                      if (canHr && status == 'pending') ...[
                                        IconButton(
                                          tooltip: 'Approve',
                                          icon: const Icon(Icons.check_circle_outline, color: Color(0xFF15803D)),
                                          onPressed: () async {
                                            await ref.read(apiClientProvider).patch('/hr/leaves/${l['id']}/decision', data: {'decision': 'approved'});
                                            await _load();
                                          },
                                        ),
                                        IconButton(
                                          tooltip: 'Reject',
                                          icon: const Icon(Icons.cancel_outlined, color: Color(0xFFB91C1C)),
                                          onPressed: () async {
                                            await ref.read(apiClientProvider).patch('/hr/leaves/${l['id']}/decision', data: {'decision': 'rejected'});
                                            await _load();
                                          },
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
                    _runs.isEmpty
                        ? const EmptyState(icon: Icons.account_balance_wallet_outlined, message: 'No payroll runs generated yet.')
                        : ListView.builder(
                            itemCount: _runs.length,
                            itemBuilder: (_, i) {
                              final r = _runs[i];
                              final items = ((r['items'] as List?) ?? []).cast<Map<String, dynamic>>();
                              return Card(
                                margin: const EdgeInsets.only(bottom: 12),
                                child: ExpansionTile(
                                  title: Text('Payroll ${r['month']}/${r['year']} • Net: ${formatCurrency(r['total_net'] as num?)}'),
                                  subtitle: Text('Gross: ${formatCurrency(r['total_gross'] as num?)} • Deductions: ${formatCurrency(r['total_deductions'] as num?)}'),
                                  trailing: Wrap(
                                    spacing: 8,
                                    crossAxisAlignment: WrapCrossAlignment.center,
                                    children: [
                                      StatusBadge('${r['status']}'),
                                      if (canHr && r['status'] != 'paid')
                                        FilledButton.tonal(
                                          onPressed: () async {
                                            await ref.read(apiClientProvider).post('/hr/payroll/runs/${r['id']}/mark-paid');
                                            await _load();
                                          },
                                          child: const Text('Mark Paid'),
                                        ),
                                    ],
                                  ),
                                  children: items
                                      .map((item) => ListTile(
                                            title: Text('${item['employee_name']} (${item['employee_code']})'),
                                            subtitle: Text('Present: ${item['present_days']}d • LOP: ${item['lop_days']}d • LOP Ded: ${formatCurrency(item['lop_deduction'] as num?)}'),
                                            trailing: Wrap(
                                              spacing: 10,
                                              crossAxisAlignment: WrapCrossAlignment.center,
                                              children: [
                                                Text(formatCurrency(item['net_pay'] as num?), style: const TextStyle(fontWeight: FontWeight.w700)),
                                                OutlinedButton.icon(
                                                  onPressed: () => PdfGenerators.printPayslip(
                                                    brand: auth.pdfHeader,
                                                    month: r['month'] as int,
                                                    year: r['year'] as int,
                                                    item: item,
                                                  ),
                                                  icon: const Icon(Icons.picture_as_pdf, size: 16),
                                                  label: const Text('Payslip'),
                                                ),
                                              ],
                                            ),
                                          ))
                                      .toList(),
                                ),
                              );
                            },
                          ),
                  ],
                ),
        ),
      ],
    );
  }
}
