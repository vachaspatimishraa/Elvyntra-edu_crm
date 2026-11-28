import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../shared/widgets/ui_kit.dart';

class OrganizationsScreen extends ConsumerStatefulWidget {
  const OrganizationsScreen({super.key});

  @override
  ConsumerState<OrganizationsScreen> createState() => _OrganizationsScreenState();
}

class _OrganizationsScreenState extends ConsumerState<OrganizationsScreen> with SingleTickerProviderStateMixin {
  late TabController _tabs;
  bool _loading = true;
  List<Map<String, dynamic>> _orgs = [];
  List<Map<String, dynamic>> _branches = [];
  List<Map<String, dynamic>> _sessions = [];

  final _crmTitleCtrl = TextEditingController();
  final _orgNameCtrl = TextEditingController();
  final _shortNameCtrl = TextEditingController();
  final _primaryHexCtrl = TextEditingController();
  final _footerCtrl = TextEditingController();
  String _instType = 'school';
  bool _showVendor = true;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 3, vsync: this);
    _load();
  }

  @override
  void dispose() {
    _tabs.dispose();
    _crmTitleCtrl.dispose();
    _orgNameCtrl.dispose();
    _shortNameCtrl.dispose();
    _primaryHexCtrl.dispose();
    _footerCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = ref.read(apiClientProvider);
    final active = ref.read(authProvider).activeOrg;
    if (active != null) {
      _crmTitleCtrl.text = active.crmTitle;
      _orgNameCtrl.text = active.name;
      _shortNameCtrl.text = active.shortName;
      _primaryHexCtrl.text =
          '#${active.primaryColor.toARGB32().toRadixString(16).substring(2).toUpperCase()}';
      _footerCtrl.text = active.receiptFooter ?? '';
      _instType = active.institutionType;
      _showVendor = active.showVendorBranding;
    }

    try {
      final res = await Future.wait([
        api.get('/organizations'),
        api.get('/organizations/branches'),
        api.get('/organizations/sessions'),
      ]);
      if (mounted) {
        setState(() {
          _orgs = ((res[0]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _branches = ((res[1]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
          _sessions = ((res[2]['items'] as List?) ?? []).cast<Map<String, dynamic>>();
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

  Future<void> _saveBranding() async {
    final active = ref.read(authProvider).activeOrg;
    if (active == null) return;
    try {
      await ref.read(apiClientProvider).patch('/organizations/${active.id}', data: {
        'name': _orgNameCtrl.text.trim(),
        'crmTitle': _crmTitleCtrl.text.trim(),
        'shortName': _shortNameCtrl.text.trim(),
        'institutionType': _instType,
        'primaryColor': _primaryHexCtrl.text.trim(),
        'receiptFooter': _footerCtrl.text.trim(),
        'showVendorBranding': _showVendor,
      });
      await ref.read(authProvider.notifier).refreshSession();
      await _load();
      if (mounted) showAppSnack(context, 'Organization branding updated');
    } catch (e) {
      if (mounted) showAppSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _uploadLogo() async {
    final f = await FilePicker.pickFile(
      type: FileType.custom,
      allowedExtensions: ['png', 'jpg', 'jpeg', 'webp'],
    );
    if (f == null) return;
    try {
      final bytes = await f.readAsBytes();
      await ref.read(apiClientProvider).uploadMultipart(
            '/organizations/logo',
            fields: {},
            fileName: f.name,
            bytes: bytes,
          );
      await ref.read(authProvider.notifier).refreshSession();
      await _load();
      if (mounted) showAppSnack(context, 'Organization logo updated');
    } catch (e) {
      if (mounted) showAppSnack(context, e.toString(), isError: true);
    }
  }

  Future<void> _createOrgDialog() async {
    final name = TextEditingController();
    final code = TextEditingController();
    final crmTitle = TextEditingController();
    final adminEmail = TextEditingController();
    final adminPass = TextEditingController(text: 'Pass@1234');
    String type = 'college';

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Create School / College Organization'),
          content: SizedBox(
            width: 440,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(controller: name, decoration: const InputDecoration(labelText: 'Official Institution Name')),
                  const SizedBox(height: 10),
                  TextField(controller: code, decoration: const InputDecoration(labelText: 'Short Code (e.g., UCER)')),
                  const SizedBox(height: 10),
                  TextField(controller: crmTitle, decoration: const InputDecoration(labelText: 'White-Label CRM Title (e.g., UCER CRM)')),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: type,
                    decoration: const InputDecoration(labelText: 'Institution Type'),
                    items: const [
                      DropdownMenuItem(value: 'school', child: Text('School (Classes & Sections)')),
                      DropdownMenuItem(value: 'college', child: Text('College (Courses & Semesters)')),
                      DropdownMenuItem(value: 'both', child: Text('Combined School & College')),
                    ],
                    onChanged: (v) => setS(() => type = v ?? type),
                  ),
                  const SizedBox(height: 10),
                  TextField(controller: adminEmail, decoration: const InputDecoration(labelText: 'Org Admin Email (optional)')),
                  const SizedBox(height: 10),
                  TextField(controller: adminPass, decoration: const InputDecoration(labelText: 'Initial Admin Password')),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                try {
                  await ref.read(apiClientProvider).post('/organizations', data: {
                    'name': name.text.trim(),
                    'code': code.text.trim(),
                    'crmTitle': crmTitle.text.trim(),
                    'institutionType': type,
                    if (adminEmail.text.trim().isNotEmpty) 'adminEmail': adminEmail.text.trim(),
                    if (adminEmail.text.trim().isNotEmpty) 'adminPassword': adminPass.text,
                  });
                  await ref.read(authProvider.notifier).refreshSession();
                  if (ctx.mounted) Navigator.pop(ctx);
                  await _load();
                  if (mounted) showAppSnack(context, 'Organization created');
                } catch (e) {
                  if (mounted) showAppSnack(context, e.toString(), isError: true);
                }
              },
              child: const Text('Create'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authProvider).user;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: 'Organizations & Branding',
          subtitle: 'White-label institution identity, branches & academic sessions',
          actions: [
            if (user?.isSuperAdmin == true)
              FilledButton.icon(
                onPressed: _createOrgDialog,
                icon: const Icon(Icons.add_business),
                label: const Text('New School / College'),
              ),
          ],
        ),
        const SizedBox(height: 12),
        TabBar(
          controller: _tabs,
          isScrollable: true,
          tabs: const [
            Tab(text: 'Branding & Profile'),
            Tab(text: 'Organizations'),
            Tab(text: 'Branches & Sessions'),
          ],
        ),
        const SizedBox(height: 14),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : TabBarView(
                  controller: _tabs,
                  children: [
                    SingleChildScrollView(
                      child: Card(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 620),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    BrandLogoAvatar(networkLogoUrl: ref.watch(authProvider).activeOrg?.logoUrl, size: 56),
                                    const SizedBox(width: 14),
                                    OutlinedButton.icon(
                                      onPressed: _uploadLogo,
                                      icon: const Icon(Icons.image_outlined),
                                      label: const Text('Upload Custom Institution Logo'),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 16),
                                TextField(controller: _orgNameCtrl, decoration: const InputDecoration(labelText: 'Official Institution Name')),
                                const SizedBox(height: 12),
                                TextField(controller: _crmTitleCtrl, decoration: const InputDecoration(labelText: 'White-Label CRM Display Name (e.g., UCER CRM)')),
                                const SizedBox(height: 12),
                                Row(
                                  children: [
                                    Expanded(child: TextField(controller: _shortNameCtrl, decoration: const InputDecoration(labelText: 'Short Name'))),
                                    const SizedBox(width: 12),
                                    Expanded(child: TextField(controller: _primaryHexCtrl, decoration: const InputDecoration(labelText: 'Primary Color (#RRGGBB)'))),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                DropdownButtonFormField<String>(
                                  initialValue: _instType,
                                  decoration: const InputDecoration(labelText: 'Institution Mode'),
                                  items: const [
                                    DropdownMenuItem(value: 'school', child: Text('School (Classes & Sections)')),
                                    DropdownMenuItem(value: 'college', child: Text('College (Courses & Semesters)')),
                                    DropdownMenuItem(value: 'both', child: Text('School & College Combined')),
                                  ],
                                  onChanged: (v) => setState(() => _instType = v ?? _instType),
                                ),
                                const SizedBox(height: 12),
                                TextField(controller: _footerCtrl, decoration: const InputDecoration(labelText: 'PDF Receipt / Certificate Footer')),
                                const SizedBox(height: 8),
                                SwitchListTile(
                                  contentPadding: EdgeInsets.zero,
                                  title: const Text('Display "Powered by Elvyntra" attribution'),
                                  value: _showVendor,
                                  onChanged: (v) => setState(() => _showVendor = v),
                                ),
                                const SizedBox(height: 12),
                                FilledButton.icon(onPressed: _saveBranding, icon: const Icon(Icons.save), label: const Text('Save Branding & Settings')),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                    ListView.separated(
                      itemCount: _orgs.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 8),
                      itemBuilder: (_, i) {
                        final o = _orgs[i];
                        final isCurrent = o['id'] == ref.watch(authProvider).activeOrg?.id;
                        return Card(
                          child: ListTile(
                            leading: BrandLogoAvatar(networkLogoUrl: o['logoUrl']?.toString()),
                            title: Text('${o['crmTitle']} (${o['code']})'),
                            subtitle: Text('${o['name']} • Mode: ${o['institutionType']}'),
                            trailing: user?.isSuperAdmin == true
                                ? (isCurrent
                                    ? const StatusBadge('active')
                                    : OutlinedButton(
                                        onPressed: () => ref.read(authProvider.notifier).switchOrganization('${o['id']}'),
                                        child: const Text('Switch'),
                                      ))
                                : const StatusBadge('active'),
                          ),
                        );
                      },
                    ),
                    ListView(
                      children: [
                        Text('Branches / Campuses', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                        const SizedBox(height: 8),
                        ..._branches.map((b) => Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: ListTile(
                                title: Text('${b['name']} (${b['code']})'),
                                subtitle: Text('${b['address'] ?? '-'} • ${b['phone'] ?? ''}'),
                                trailing: b['is_main'] == 1 ? const StatusBadge('active') : null,
                              ),
                            )),
                        const SizedBox(height: 16),
                        Text('Academic Sessions', style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                        const SizedBox(height: 8),
                        ..._sessions.map((s) => Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: ListTile(
                                title: Text('${s['name']}'),
                                subtitle: Text('${s['start_date']} to ${s['end_date']}'),
                                trailing: s['is_active'] == 1 ? const StatusBadge('active') : const StatusBadge('pending'),
                              ),
                            )),
                      ],
                    ),
                  ],
                ),
        ),
      ],
    );
  }
}
