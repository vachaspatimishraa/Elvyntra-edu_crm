import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/date_time_picker_fields.dart';
import '../../shared/widgets/ui_kit.dart';
import '../students/widgets/student_dialogs.dart';

class AcademicsScreen extends ConsumerStatefulWidget {
  const AcademicsScreen({super.key});

  @override
  ConsumerState<AcademicsScreen> createState() => _AcademicsScreenState();
}

class _AcademicsScreenState extends ConsumerState<AcademicsScreen> with SingleTickerProviderStateMixin {
  late TabController _tabs;
  bool _loading = true;
  List<Map<String, dynamic>> _programs = [];
  List<Map<String, dynamic>> _cohorts = [];
  List<Map<String, dynamic>> _subjects = [];
  List<Map<String, dynamic>> _slots = [];
  List<Map<String, dynamic>> _teachers = [];

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 4, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    if (ref.read(authProvider).activeOrg == null) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    setState(() => _loading = true);
    final api = ref.read(apiClientProvider);
    try {
      final res = await Future.wait([
        api.get('/academics/programs'),
        api.get('/academics/cohorts'),
        api.get('/academics/subjects'),
        api.get('/academics/timetable'),
        api.get('/employees', query: {'employeeType': 'teaching', 'limit': 500}),
      ]);
      if (mounted) {
        setState(() {
          _programs = ((res[0]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _cohorts = ((res[1]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _subjects = ((res[2]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _slots = ((res[3]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _teachers = ((res[4]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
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

  Future<void> _addProgramDialog() async {
    final vocab = ref.read(authProvider).vocab;
    final name = TextEditingController();
    final code = TextEditingController();
    final duration = TextEditingController();

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        insetPadding: AppResponsive.dialogInsetPadding(ctx),
        title: Text('Add ${vocab.programLabel}'),
        content: AppResponsive.alertContent(
          ctx,
          maxWidth: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: name, decoration: InputDecoration(labelText: '${vocab.programLabel} Name')),
              const SizedBox(height: 10),
              TextField(controller: code, decoration: const InputDecoration(labelText: 'Code (e.g., G11 / BCA)')),
              const SizedBox(height: 10),
              TextField(controller: duration, decoration: const InputDecoration(labelText: 'Duration Label')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              try {
                await ref.read(apiClientProvider).post('/academics/programs', data: {
                  'name': name.text.trim(),
                  'code': code.text.trim(),
                  'programKind': vocab.isCollege ? 'college_course' : 'school_class',
                  'durationLabel': duration.text.trim(),
                });
                if (ctx.mounted) Navigator.pop(ctx);
                await _load();
                if (mounted) showAppSnack(context, '${vocab.programLabel} created');
              } catch (e) {
                if (mounted) showAppSnack(context, e.toString(), isError: true);
              }
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }

  Future<void> _addCohortDialog() async {
    final auth = ref.read(authProvider);
    final sessionId = auth.activeSessionId;
    if (_programs.isEmpty || sessionId == null) {
      showAppSnack(context, 'Create a ${auth.vocab.programLabel} first', isError: true);
      return;
    }
    String selectedProgram = _programs.first['id'].toString();
    final name = TextEditingController();

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          insetPadding: AppResponsive.dialogInsetPadding(ctx),
          title: Text('Add ${auth.vocab.cohortLabel}'),
          content: AppResponsive.alertContent(
            ctx,
            maxWidth: 380,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: selectedProgram,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: auth.vocab.programLabel),
                  items: _programs
                      .map((p) => DropdownMenuItem(
                            value: '${p['id']}',
                            child: Text('${p['name']}', overflow: TextOverflow.ellipsis),
                          ))
                      .toList(),
                  onChanged: (v) => setS(() => selectedProgram = v ?? selectedProgram),
                ),
                const SizedBox(height: 10),
                TextField(controller: name, decoration: InputDecoration(labelText: '${auth.vocab.cohortLabel} Name')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                try {
                  await ref.read(apiClientProvider).post('/academics/cohorts', data: {
                    'programId': selectedProgram,
                    'sessionId': sessionId,
                    'name': name.text.trim(),
                    'cohortKind': auth.vocab.isCollege ? 'semester_batch' : 'section',
                  });
                  if (ctx.mounted) Navigator.pop(ctx);
                  await _load();
                  if (mounted) showAppSnack(context, '${auth.vocab.cohortLabel} created');
                } catch (e) {
                  if (mounted) showAppSnack(context, e.toString(), isError: true);
                }
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _addSlotDialog() async {
    final auth = ref.read(authProvider);
    final sessionId = auth.activeSessionId;
    if (_cohorts.isEmpty || _subjects.isEmpty || sessionId == null) {
      showAppSnack(context, 'Cohorts and subjects are required first', isError: true);
      return;
    }
    String cohortId = '${_cohorts.first['id']}';
    String subjectId = '${_subjects.first['id']}';
    String? teacherId = _teachers.isNotEmpty ? '${_teachers.first['id']}' : null;
    String day = 'Mon';
    final startCtrl = TextEditingController(text: '11:00');
    final endCtrl = TextEditingController(text: '11:50');
    final roomCtrl = TextEditingController(text: 'Room 102');

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          insetPadding: AppResponsive.dialogInsetPadding(ctx),
          title: const Text('Schedule Timetable Slot'),
          content: AppResponsive.alertContent(
            ctx,
            maxWidth: 420,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: cohortId,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: auth.vocab.cohortLabel),
                  items: _cohorts
                      .map((c) => DropdownMenuItem(
                            value: '${c['id']}',
                            child: Text('${c['program_name']} • ${c['name']}', overflow: TextOverflow.ellipsis),
                          ))
                      .toList(),
                  onChanged: (v) => setS(() => cohortId = v ?? cohortId),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: subjectId,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Subject'),
                  items: _subjects
                      .map((s) => DropdownMenuItem(
                            value: '${s['id']}',
                            child: Text('${s['name']} (${s['code']})', overflow: TextOverflow.ellipsis),
                          ))
                      .toList(),
                  onChanged: (v) => setS(() => subjectId = v ?? subjectId),
                ),
                const SizedBox(height: 10),
                if (_teachers.isNotEmpty)
                  DropdownButtonFormField<String>(
                    initialValue: teacherId,
                    isExpanded: true,
                    decoration: InputDecoration(labelText: auth.vocab.teacherLabel),
                    items: _teachers
                        .map((t) => DropdownMenuItem(
                              value: '${t['id']}',
                              child: Text('${t['first_name']} ${t['last_name']}', overflow: TextOverflow.ellipsis),
                            ))
                        .toList(),
                    onChanged: (v) => setS(() => teacherId = v),
                  ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: day,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Day'),
                  items: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                      .map((d) => DropdownMenuItem(value: d, child: Text(d)))
                      .toList(),
                  onChanged: (v) => setS(() => day = v ?? day),
                ),
                const SizedBox(height: 10),
                ResponsiveFormRow(
                  minRowWidth: 320,
                  children: [
                    TimePickerField(controller: startCtrl, labelText: 'Start Time (HH:MM)'),
                    TimePickerField(controller: endCtrl, labelText: 'End Time (HH:MM)'),
                  ],
                ),
                const SizedBox(height: 10),
                TextField(controller: roomCtrl, decoration: const InputDecoration(labelText: 'Room / Lab')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                try {
                  await ref.read(apiClientProvider).post('/academics/timetable', data: {
                    'sessionId': sessionId,
                    'cohortId': cohortId,
                    'subjectId': subjectId,
                    'teacherId': ?teacherId,
                    'dayOfWeek': day,
                    'startTime': startCtrl.text.trim(),
                    'endTime': endCtrl.text.trim(),
                    'roomNo': roomCtrl.text.trim(),
                  });
                  if (ctx.mounted) Navigator.pop(ctx);
                  await _load();
                  if (mounted) showAppSnack(context, 'Timetable slot added');
                } catch (e) {
                  if (mounted) showAppSnack(context, e.toString(), isError: true);
                }
              },
              child: const Text('Schedule'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _showStudentsDialog({required String title, String? programId, String? cohortId}) async {
    bool loading = true;
    List<Map<String, dynamic>> students = [];
    String? error;
    final filterCtrl = TextEditingController();

    Future<void> fetchStudents(StateSetter setS) async {
      try {
        final query = <String, dynamic>{
          'programId': ?programId,
          'cohortId': ?cohortId,
        };
        final res = await ref.read(apiClientProvider).get('/students', query: query);
        students = ((res['items'] as List?) ?? []).cast<Map<String, dynamic>>();
        loading = false;
      } catch (e) {
        error = e.toString();
        loading = false;
      }
      if (mounted) setS(() {});
    }

    bool started = false;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) {
          if (!started) {
            started = true;
            fetchStudents(setS);
          }
          final user = ref.watch(authProvider).user;
          final canViewStudents = user?.canViewStudents == true;
          final canManageStudents = user?.canManageStudents == true;

          final q = filterCtrl.text.trim().toLowerCase();
          final visible = q.isEmpty
              ? students
              : students.where((s) {
                  final full = canViewStudents
                      ? '${s['first_name']} ${s['last_name']} ${s['admission_no']} ${s['roll_no'] ?? ''} ${s['phone'] ?? ''}'.toLowerCase()
                      : '${s['first_name']} ${s['last_name']}'.toLowerCase();
                  return full.contains(q);
                }).toList();

          return ResponsiveDialogShell(
            maxWidth: 740,
            maxHeight: 620,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
                  child: Row(
                    children: [
                      const Icon(Icons.people_outline),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title, style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                            Text(loading ? 'Loading enrolled students...' : '${students.length} student(s) enrolled',
                                style: Theme.of(context).textTheme.bodySmall),
                          ],
                        ),
                      ),
                      IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                  child: TextField(
                    controller: filterCtrl,
                    onChanged: (_) => setS(() {}),
                    decoration: InputDecoration(
                      hintText: canViewStudents
                          ? 'Filter by name, admission no., roll no., phone...'
                          : 'Filter by student name...',
                      prefixIcon: const Icon(Icons.search),
                      isDense: true,
                    ),
                  ),
                ),
                const Divider(height: 1),
                Expanded(
                  child: loading
                      ? const Center(child: CircularProgressIndicator())
                      : error != null
                          ? Center(child: Padding(padding: const EdgeInsets.all(20), child: Text(error!)))
                          : visible.isEmpty
                              ? const EmptyState(icon: Icons.people_outline, message: 'No students enrolled here yet.')
                              : ListView.separated(
                                  padding: const EdgeInsets.all(14),
                                  itemCount: visible.length,
                                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                                  itemBuilder: (_, i) {
                                    final s = visible[i];
                                    final fullName = '${s['first_name']} ${s['last_name']}'.trim();
                                    if (!canViewStudents) {
                                      return Card(
                                        child: ListTile(
                                          leading: CircleAvatar(child: Text(safeInitial(s['first_name'], fallback: 'S'))),
                                          title: Text(fullName),
                                        ),
                                      );
                                    }
                                    final details = [
                                      if (s['cohort_name'] != null && s['cohort_name'].toString().isNotEmpty) '${s['cohort_name']}',
                                      if (s['academic_year'] != null && s['academic_year'].toString().isNotEmpty) '${s['academic_year']}',
                                      if (s['semester'] != null && s['semester'].toString().isNotEmpty) '${s['semester']}',
                                      if (s['roll_no'] != null && s['roll_no'].toString().isNotEmpty) 'Roll: ${s['roll_no']}',
                                      if (s['phone'] != null && s['phone'].toString().isNotEmpty) '${s['phone']}',
                                    ].join(' • ');
                                    return ResponsiveEntityCard(
                                      onTap: () => StudentDialogs.openStudentDetail(
                                        context: context,
                                        ref: ref,
                                        studentId: '${s['id']}',
                                        programs: _programs,
                                        cohorts: _cohorts,
                                        onChanged: () {
                                          fetchStudents(setS);
                                          _load();
                                        },
                                      ),
                                      leading: CircleAvatar(child: Text(safeInitial(s['first_name'], fallback: 'S'))),
                                      title: Text('$fullName (${s['admission_no']})'),
                                      subtitle: Text(details.isEmpty ? 'No extra details' : details),
                                      trailingWidgets: [
                                        StatusBadge('${s['status']}'),
                                        if (canManageStudents) ...[
                                          IconButton(
                                            tooltip: 'Edit Student Details',
                                            icon: const Icon(Icons.edit_outlined, size: 19),
                                            onPressed: () => StudentDialogs.openStudentFormDialog(
                                              context: context,
                                              ref: ref,
                                              programs: _programs,
                                              cohorts: _cohorts,
                                              existing: s,
                                              onChanged: () {
                                                fetchStudents(setS);
                                                _load();
                                              },
                                            ),
                                          ),
                                          IconButton(
                                            tooltip: 'Delete Student',
                                            icon: const Icon(Icons.delete_outline, size: 19, color: Color(0xFFB91C1C)),
                                            onPressed: () => StudentDialogs.confirmAndDeleteStudent(
                                              context: context,
                                              ref: ref,
                                              student: s,
                                              onChanged: () {
                                                fetchStudents(setS);
                                                _load();
                                              },
                                            ),
                                          ),
                                        ],
                                        const Icon(Icons.chevron_right),
                                      ],
                                    );
                                  },
                                ),
                ),
              ],
            ),
          );
        },
      ),
    );
    filterCtrl.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<String?>(authProvider.select((s) => s.activeOrg?.id), (prev, next) {
      if (prev != next) _load();
    });
    final auth = ref.watch(authProvider);
    if (auth.activeOrg == null) {
      return const EmptyState(
        icon: Icons.school_outlined,
        message: 'Create or select an organization first before configuring classes, subjects, or timetables.',
      );
    }
    final canEdit = auth.user?.canManageAcademics == true;
    final canEditTimetable = canEdit || auth.user?.canManageTimetable == true;

    return NestedScrollView(
      headerSliverBuilder: (_, _) => [
        SliverToBoxAdapter(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SectionHeader(
                title: 'Academics & Timetable',
                subtitle: '${auth.vocab.programsPlural}, ${auth.vocab.cohortsPlural}, subjects & conflict-free schedules',
                actions: [
                  if (canEdit)
                    OutlinedButton.icon(
                      onPressed: _addProgramDialog,
                      icon: const Icon(Icons.add),
                      label: Text('New ${auth.vocab.programLabel}'),
                    ),
                  if (canEdit)
                    OutlinedButton.icon(
                      onPressed: _addCohortDialog,
                      icon: const Icon(Icons.add),
                      label: Text('New ${auth.vocab.cohortLabel}'),
                    ),
                  if (canEditTimetable)
                    FilledButton.icon(
                      onPressed: _addSlotDialog,
                      icon: const Icon(Icons.schedule),
                      label: const Text('Add Timetable Slot'),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              TabBar(
                controller: _tabs,
                isScrollable: true,
                tabAlignment: TabAlignment.start,
                tabs: [
                  Tab(text: auth.vocab.programsPlural),
                  Tab(text: auth.vocab.cohortsPlural),
                  const Tab(text: 'Subjects'),
                  const Tab(text: 'Timetable'),
                ],
              ),
              const SizedBox(height: 12),
            ],
          ),
        ),
      ],
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : TabBarView(
              controller: _tabs,
              children: [
                ListView.separated(
                  itemCount: _programs.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final p = _programs[i];
                    return ResponsiveEntityCard(
                      onTap: () => _showStudentsDialog(
                        title: '${p['name']} (${p['code']}) — Enrolled Students',
                        programId: '${p['id']}',
                      ),
                      leading: const Icon(Icons.class_outlined),
                      title: Text('${p['name']} (${p['code']})'),
                      subtitle: Text(
                        '${p['duration_label'] ?? ''} • Branch: ${p['branch_name'] ?? 'All'} • '
                        'Students: ${p['student_count'] ?? 0}',
                      ),
                      trailingWidgets: [
                        StatusBadge('${p['program_kind']}'),
                        const Icon(Icons.chevron_right),
                      ],
                    );
                  },
                ),
                ListView.separated(
                  itemCount: _cohorts.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final c = _cohorts[i];
                    return ResponsiveEntityCard(
                      onTap: () => _showStudentsDialog(
                        title: '${c['program_name']} — ${c['name']} — Enrolled Students',
                        cohortId: '${c['id']}',
                      ),
                      leading: const Icon(Icons.groups_outlined),
                      title: Text('${c['program_name']} — ${c['name']}'),
                      subtitle: Text(
                        'Session: ${c['session_name']} • Capacity: ${c['capacity']} • '
                        'Students: ${c['student_count'] ?? 0} • Lead: ${c['class_teacher_name'] ?? 'Unassigned'}',
                      ),
                      trailingWidgets: [
                        StatusBadge('${c['cohort_kind']}'),
                        const Icon(Icons.chevron_right),
                      ],
                    );
                  },
                ),
                ListView.separated(
                  itemCount: _subjects.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (_, i) {
                    final s = _subjects[i];
                    return ResponsiveEntityCard(
                      leading: const Icon(Icons.menu_book_outlined),
                      title: Text('${s['name']} (${s['code']})'),
                      subtitle: Text('${s['program_name']} • ${auth.vocab.teacherLabel}: ${s['teacher_name'] ?? '-'} • Credits: ${s['credits']}'),
                      trailingWidgets: [StatusBadge('${s['subject_type']}')],
                    );
                  },
                ),
                _slots.isEmpty
                    ? const EmptyState(icon: Icons.schedule, message: 'No timetable slots scheduled.')
                    : ListView.separated(
                        itemCount: _slots.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 8),
                        itemBuilder: (_, i) {
                          final t = _slots[i];
                          return ResponsiveEntityCard(
                            leading: Chip(label: Text('${t['day_of_week']}')),
                            title: Text('${t['start_time']} - ${t['end_time']} • ${t['subject_name']}'),
                            subtitle: Text('${t['program_name']} (${t['cohort_name']}) • ${t['teacher_name'] ?? '-'} • ${t['room_no'] ?? '-'}'),
                            trailingWidgets: [
                              if (canEditTimetable)
                                IconButton(
                                  icon: const Icon(Icons.delete_outline),
                                  onPressed: () async {
                                    try {
                                      await ref.read(apiClientProvider).delete('/academics/timetable/${t['id']}');
                                      await _load();
                                    } catch (e) {
                                      if (context.mounted) showAppSnack(context, e.toString(), isError: true);
                                    }
                                  },
                                ),
                            ],
                          );
                        },
                      ),
              ],
            ),
    );
  }
}
