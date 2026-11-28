import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/pdf_generators.dart';
import '../../shared/widgets/ui_kit.dart';

class ExamsScreen extends ConsumerStatefulWidget {
  const ExamsScreen({super.key});

  @override
  ConsumerState<ExamsScreen> createState() => _ExamsScreenState();
}

class _ExamsScreenState extends ConsumerState<ExamsScreen> with SingleTickerProviderStateMixin {
  late TabController _tabs;
  bool _loading = true;
  List<Map<String, dynamic>> _exams = [];
  List<Map<String, dynamic>> _certificates = [];
  List<Map<String, dynamic>> _students = [];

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
    try {
      final res = await Future.wait([
        api.get('/exams'),
        api.get('/exams/certificates'),
        api.get('/students'),
      ]);
      if (mounted) {
        setState(() {
          _exams = ((res[0]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _certificates = ((res[1]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _students = ((res[2]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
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

  Future<void> _marksDialog(Map<String, dynamic> exam, Map<String, dynamic> subject) async {
    final res = await ref.read(apiClientProvider).get(
      '/exams/${exam['id']}/marks',
      query: {'subjectId': subject['subject_id']},
    );
    if (!mounted) return;
    final rows = ((res['items'] as List?) ?? []).cast<Map<String, dynamic>>();
    final controllers = <String, TextEditingController>{
      for (final r in rows)
        '${r['student_id']}': TextEditingController(text: r['marks_obtained'] != null ? '${r['marks_obtained']}' : ''),
    };

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Marks Entry — ${subject['subject_name']} (Max ${subject['max_marks']})'),
        content: SizedBox(
          width: 520,
          height: 380,
          child: ListView.separated(
            itemCount: rows.length,
            separatorBuilder: (_, _) => const SizedBox(height: 8),
            itemBuilder: (_, i) {
              final r = rows[i];
              final sid = '${r['student_id']}';
              return ListTile(
                title: Text('${r['student_name']} (${r['admission_no']})'),
                subtitle: Text('Current Grade: ${r['grade'] ?? '-'}'),
                trailing: SizedBox(
                  width: 110,
                  child: TextField(
                    controller: controllers[sid],
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(labelText: 'Marks'),
                  ),
                ),
              );
            },
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              final entries = rows
                  .where((r) => controllers['${r['student_id']}']!.text.trim().isNotEmpty)
                  .map((r) => {
                        'studentId': r['student_id'],
                        'marksObtained': num.tryParse(controllers['${r['student_id']}']!.text.trim()) ?? 0,
                      })
                  .toList();
              if (entries.isEmpty) return;
              try {
                await ref.read(apiClientProvider).post('/exams/${exam['id']}/marks/bulk', data: {
                  'subjectId': subject['subject_id'],
                  'entries': entries,
                });
                if (ctx.mounted) Navigator.pop(ctx);
                await _load();
                if (mounted) showAppSnack(context, 'Marks saved & grades computed');
              } catch (e) {
                if (mounted) showAppSnack(context, e.toString(), isError: true);
              }
            },
            child: const Text('Save Marks'),
          ),
        ],
      ),
    );
  }

  Future<void> _issueCertificateDialog() async {
    if (_students.isEmpty) return;
    String studentId = '${_students.first['id']}';
    String certType = 'bonafide';
    final purposeCtrl = TextEditingController();

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Issue Official Certificate'),
          content: SizedBox(
            width: 400,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: studentId,
                  decoration: const InputDecoration(labelText: 'Student'),
                  items: _students.map((s) => DropdownMenuItem(value: '${s['id']}', child: Text('${s['first_name']} ${s['last_name']} (${s['admission_no']})'))).toList(),
                  onChanged: (v) => setS(() => studentId = v ?? studentId),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: certType,
                  decoration: const InputDecoration(labelText: 'Certificate Type'),
                  items: const [
                    DropdownMenuItem(value: 'bonafide', child: Text('Bonafide Certificate')),
                    DropdownMenuItem(value: 'transfer', child: Text('Transfer Certificate (TC)')),
                    DropdownMenuItem(value: 'character', child: Text('Character Certificate')),
                    DropdownMenuItem(value: 'completion', child: Text('Course Completion')),
                  ],
                  onChanged: (v) => setS(() => certType = v ?? certType),
                ),
                const SizedBox(height: 10),
                TextField(controller: purposeCtrl, decoration: const InputDecoration(labelText: 'Purpose / Remarks')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                try {
                  await ref.read(apiClientProvider).post('/exams/certificates', data: {
                    'studentId': studentId,
                    'certType': certType,
                    'purpose': purposeCtrl.text.trim(),
                  });
                  if (ctx.mounted) Navigator.pop(ctx);
                  await _load();
                  if (mounted) showAppSnack(context, 'Certificate issued');
                } catch (e) {
                  if (mounted) showAppSnack(context, e.toString(), isError: true);
                }
              },
              child: const Text('Issue Certificate'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _printReportCard(Map<String, dynamic> exam) async {
    if (_students.isEmpty) return;
    final cohortStudents = _students.where((s) => s['cohort_id'] == exam['cohort_id']).toList();
    final target = cohortStudents.isNotEmpty ? cohortStudents.first : _students.first;
    try {
      final report = await ref.read(apiClientProvider).get('/exams/report-card', query: {
        'examId': exam['id'],
        'studentId': target['id'],
      });
      await PdfGenerators.printReportCard(brand: ref.read(authProvider).pdfHeader, report: report);
    } catch (e) {
      if (mounted) showAppSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final canCert = auth.user?.canIssueCertificates == true;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: 'Exams, Report Cards & Certificates',
          subtitle: 'Marks entry, auto-grading, PDF report cards & TC / Bonafide certificates',
          actions: [
            if (canCert)
              FilledButton.icon(onPressed: _issueCertificateDialog, icon: const Icon(Icons.workspace_premium), label: const Text('Issue Certificate')),
          ],
        ),
        const SizedBox(height: 12),
        TabBar(
          controller: _tabs,
          tabs: const [
            Tab(text: 'Exams & Marks'),
            Tab(text: 'Issued Certificates'),
          ],
        ),
        const SizedBox(height: 12),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabs,
                  children: [
                    _exams.isEmpty
                        ? const EmptyState(icon: Icons.assignment_outlined, message: 'No exams scheduled yet.')
                        : ListView.builder(
                            itemCount: _exams.length,
                            itemBuilder: (_, i) {
                              final ex = _exams[i];
                              final subjects = ((ex['subjects'] as List?) ?? []).cast<Map<String, dynamic>>();
                              return Card(
                                margin: const EdgeInsets.only(bottom: 10),
                                child: ExpansionTile(
                                  title: Text('${ex['name']} (${ex['program_name']} • ${ex['cohort_name']})'),
                                  subtitle: Text('${ex['start_date']} to ${ex['end_date']} • ${ex['exam_type']}'),
                                  trailing: OutlinedButton.icon(
                                    onPressed: () => _printReportCard(ex),
                                    icon: const Icon(Icons.picture_as_pdf, size: 16),
                                    label: const Text('Report Card PDF'),
                                  ),
                                  children: subjects
                                      .map((sub) => ListTile(
                                            title: Text('${sub['subject_name']} (${sub['subject_code']})'),
                                            subtitle: Text('Date: ${sub['exam_date']} • Max: ${sub['max_marks']} • Pass: ${sub['passing_marks']}'),
                                            trailing: FilledButton.tonal(
                                              onPressed: () => _marksDialog(ex, sub),
                                              child: const Text('Enter Marks'),
                                            ),
                                          ))
                                      .toList(),
                                ),
                              );
                            },
                          ),
                    _certificates.isEmpty
                        ? const EmptyState(icon: Icons.workspace_premium_outlined, message: 'No certificates issued yet.')
                        : ListView.separated(
                            itemCount: _certificates.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 8),
                            itemBuilder: (_, i) {
                              final c = _certificates[i];
                              return Card(
                                child: ListTile(
                                  leading: const Icon(Icons.verified_outlined),
                                  title: Text('${c['certificate_no']} — ${c['student_name']}'),
                                  subtitle: Text('${c['cert_type'].toString().toUpperCase()} • Issued: ${c['issue_date']} • ${c['purpose'] ?? ''}'),
                                  trailing: OutlinedButton.icon(
                                    onPressed: () => PdfGenerators.printCertificate(brand: auth.pdfHeader, cert: c),
                                    icon: const Icon(Icons.picture_as_pdf, size: 16),
                                    label: const Text('Print PDF'),
                                  ),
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
