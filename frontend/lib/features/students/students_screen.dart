import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/ui_kit.dart';
import 'widgets/student_dialogs.dart';

class StudentsScreen extends ConsumerStatefulWidget {
  const StudentsScreen({super.key});

  @override
  ConsumerState<StudentsScreen> createState() => _StudentsScreenState();
}

class _StudentsScreenState extends ConsumerState<StudentsScreen> {
  bool _loading = true;
  List<Map<String, dynamic>> _students = [];
  List<Map<String, dynamic>> _programs = [];
  List<Map<String, dynamic>> _cohorts = [];
  String? _filterProgramId;
  String? _filterCohortId;
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = ref.read(apiClientProvider);
    try {
      final query = <String, dynamic>{
        if (_searchCtrl.text.trim().isNotEmpty) 'search': _searchCtrl.text.trim(),
        'programId': ?_filterProgramId,
        'cohortId': ?_filterCohortId,
      };
      final res = await Future.wait([
        api.get('/students', query: query.isEmpty ? null : query),
        api.get('/academics/programs'),
        api.get('/academics/cohorts'),
      ]);
      if (mounted) {
        setState(() {
          _students = ((res[0]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _programs = ((res[1]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _cohorts = ((res[2]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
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

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final canManage = auth.user?.canManageStudents == true;
    final cohortFilterOptions = _filterProgramId == null
        ? _cohorts
        : _cohorts.where((c) => '${c['program_id']}' == _filterProgramId).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: 'Students & Documents',
          subtitle: 'Manage student records, addresses, guardians, uploaded documents, fee ledgers & academic progress',
          actions: [
            if (_programs.isNotEmpty)
              SizedBox(
                width: 190,
                child: DropdownButtonFormField<String?>(
                  initialValue: _filterProgramId,
                  isDense: true,
                  decoration: InputDecoration(labelText: auth.vocab.programLabel),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('All')),
                    ..._programs.map((p) => DropdownMenuItem<String?>(value: '${p['id']}', child: Text('${p['name']}'))),
                  ],
                  onChanged: (v) {
                    setState(() {
                      _filterProgramId = v;
                      if (v != null &&
                          _filterCohortId != null &&
                          !_cohorts.any((c) => '${c['id']}' == _filterCohortId && '${c['program_id']}' == v)) {
                        _filterCohortId = null;
                      }
                    });
                    _load();
                  },
                ),
              ),
            if (cohortFilterOptions.isNotEmpty)
              SizedBox(
                width: 190,
                child: DropdownButtonFormField<String?>(
                  initialValue: cohortFilterOptions.any((c) => '${c['id']}' == _filterCohortId) ? _filterCohortId : null,
                  isDense: true,
                  decoration: InputDecoration(labelText: auth.vocab.cohortLabel),
                  items: [
                    const DropdownMenuItem<String?>(value: null, child: Text('All')),
                    ...cohortFilterOptions.map((c) => DropdownMenuItem<String?>(value: '${c['id']}', child: Text('${c['name']}'))),
                  ],
                  onChanged: (v) {
                    setState(() => _filterCohortId = v);
                    _load();
                  },
                ),
              ),
            SizedBox(
              width: 220,
              child: TextField(
                controller: _searchCtrl,
                onSubmitted: (_) => _load(),
                decoration: InputDecoration(
                  hintText: 'Search name, ID, phone...',
                  suffixIcon: IconButton(onPressed: _load, icon: const Icon(Icons.search)),
                ),
              ),
            ),
            if (canManage)
              FilledButton.icon(
                onPressed: () => StudentDialogs.openStudentFormDialog(
                  context: context,
                  ref: ref,
                  programs: _programs,
                  cohorts: _cohorts,
                  onChanged: _load,
                ),
                icon: const Icon(Icons.person_add),
                label: const Text('Add Student'),
              ),
          ],
        ),
        const SizedBox(height: 14),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _students.isEmpty
                  ? const EmptyState(icon: Icons.people_outline, message: 'No students found.')
                  : ListView.separated(
                      itemCount: _students.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 8),
                      itemBuilder: (_, i) {
                        final s = _students[i];
                        final balance = (s['pending_fee_balance'] as num?) ?? 0;
                        return Card(
                          child: ListTile(
                            onTap: () => StudentDialogs.openStudentDetail(
                              context: context,
                              ref: ref,
                              studentId: '${s['id']}',
                              programs: _programs,
                              cohorts: _cohorts,
                              onChanged: _load,
                            ),
                            leading: CircleAvatar(child: Text('${s['first_name']}'[0])),
                            title: Text('${s['first_name']} ${s['last_name']} (${s['admission_no']})'),
                            subtitle: Text(
                              '${s['program_name'] ?? '-'} • ${s['cohort_name'] ?? '-'}'
                              '${s['academic_year'] != null && s['academic_year'].toString().isNotEmpty ? ' • ${s['academic_year']}' : ''}'
                              '${s['semester'] != null && s['semester'].toString().isNotEmpty ? ' • ${s['semester']}' : ''}'
                              ' • Docs: ${s['verified_docs_count']}/${s['total_docs_count']} verified'
                              '${s['city'] != null && s['city'].toString().isNotEmpty ? ' • ${s['city']}' : ''}',
                            ),
                            trailing: Wrap(
                              spacing: 8,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                if (balance > 0)
                                  Text('Due ${formatCurrency(balance)}',
                                      style: const TextStyle(color: Color(0xFFB91C1C), fontWeight: FontWeight.w700)),
                                StatusBadge('${s['status']}'),
                                if (canManage) ...[
                                  IconButton(
                                    tooltip: 'Edit Student Details',
                                    icon: const Icon(Icons.edit_outlined, size: 19),
                                    onPressed: () => StudentDialogs.openStudentFormDialog(
                                      context: context,
                                      ref: ref,
                                      programs: _programs,
                                      cohorts: _cohorts,
                                      existing: s,
                                      onChanged: _load,
                                    ),
                                  ),
                                  IconButton(
                                    tooltip: 'Delete Student',
                                    icon: const Icon(Icons.delete_outline, size: 19, color: Color(0xFFB91C1C)),
                                    onPressed: () => StudentDialogs.confirmAndDeleteStudent(
                                      context: context,
                                      ref: ref,
                                      student: s,
                                      onChanged: _load,
                                    ),
                                  ),
                                ],
                                const Icon(Icons.chevron_right),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
        ),
      ],
    );
  }
}
