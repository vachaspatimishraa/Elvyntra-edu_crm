import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import '../../core/auth/edu_permissions.dart';
import '../../shared/widgets/ui_kit.dart';

class UsersAndAccessScreen extends ConsumerWidget {
  const UsersAndAccessScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currentUser = ref.watch(authProvider).user;
    if (currentUser == null || !currentUser.canManageUsers) {
      return const EmptyState(
        icon: Icons.gpp_bad_outlined,
        message: 'Access Restricted: Only Administrators can manage Users & Module Access.',
      );
    }
    return const _UsersAndAccessBody();
  }
}

class _UsersAndAccessBody extends ConsumerStatefulWidget {
  const _UsersAndAccessBody();

  @override
  ConsumerState<_UsersAndAccessBody> createState() => _UsersAndAccessBodyState();
}

class _UsersAndAccessBodyState extends ConsumerState<_UsersAndAccessBody> {
  bool _loading = true;
  List<Map<String, dynamic>> _users = [];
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
    try {
      final res = await ref.read(apiClientProvider).get('/organizations/users');
      if (mounted) {
        setState(() {
          _users = ((res['items'] as List?) ?? []).cast<Map<String, dynamic>>();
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

  Future<void> _openUserAccessEditor({Map<String, dynamic>? existing}) async {
    final isEdit = existing != null;
    final nameCtrl = TextEditingController(text: existing?['full_name']?.toString() ?? '');
    final emailCtrl = TextEditingController(text: existing?['email']?.toString() ?? '');
    final phoneCtrl = TextEditingController(text: existing?['phone']?.toString() ?? '');
    final passwordCtrl = TextEditingController(text: '');

    String selectedRole = existing?['role']?.toString() ?? 'hr_manager';
    if (!kRolePresets.any((p) => p.roleId == selectedRole)) {
      selectedRole = 'staff';
    }

    final initialPreset = kRolePresets.firstWhere((p) => p.roleId == selectedRole);
    final Set<String> selectedModules = existing != null
        ? ((existing['modules'] as List?) ?? []).map((e) => e.toString()).toSet()
        : {...initialPreset.modules};
    final Set<String> selectedPermissions = existing != null
        ? ((existing['permissions'] as List?) ?? []).map((e) => e.toString()).toSet()
        : {...initialPreset.permissions};

    void applyPreset(String roleId) {
      final preset = kRolePresets.firstWhere((p) => p.roleId == roleId);
      selectedRole = roleId;
      selectedModules
        ..clear()
        ..addAll(preset.modules);
      selectedPermissions
        ..clear()
        ..addAll(preset.permissions);
    }

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) {
          final isFullAdmin = selectedRole == 'org_admin';
          return Dialog(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 820, maxHeight: 720),
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(22, 18, 12, 10),
                    child: Row(
                      children: [
                        const Icon(Icons.admin_panel_settings_outlined, size: 26),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                isEdit ? 'Edit User & Module Access' : 'Create User & Assign Permissions',
                                style: Theme.of(context).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
                              ),
                              Text(
                                'Grant full admin control or customize specific CRM modules & permissions',
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ],
                          ),
                        ),
                        IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
                      ],
                    ),
                  ),
                  const Divider(height: 1),
                  Expanded(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: TextField(
                                  controller: nameCtrl,
                                  decoration: const InputDecoration(labelText: 'Full Name *'),
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: TextField(
                                  controller: emailCtrl,
                                  enabled: !isEdit,
                                  decoration: const InputDecoration(labelText: 'Work Email *'),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          Row(
                            children: [
                              if (!isEdit) ...[
                                Expanded(
                                  child: TextField(
                                    controller: passwordCtrl,
                                    obscureText: true,
                                    decoration: const InputDecoration(labelText: 'Initial Password (min 6 chars) *'),
                                  ),
                                ),
                                const SizedBox(width: 12),
                              ],
                              Expanded(
                                child: TextField(
                                  controller: phoneCtrl,
                                  decoration: const InputDecoration(labelText: 'Phone (optional)'),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 14),
                          DropdownButtonFormField<String>(
                            initialValue: selectedRole,
                            decoration: const InputDecoration(
                              labelText: 'Access Template / Role Preset',
                              helperText: 'Choose a preset or select Custom Module Access to hand-pick permissions below',
                            ),
                            items: kRolePresets
                                .map((p) => DropdownMenuItem(value: p.roleId, child: Text(p.label)))
                                .toList(),
                            onChanged: (val) {
                              if (val != null) {
                                setS(() => applyPreset(val));
                              }
                            },
                          ),
                          const SizedBox(height: 18),
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Text(
                                'Module & Feature Permissions',
                                style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                              ),
                              if (!isFullAdmin)
                                Text(
                                  '${selectedModules.length} modules • ${selectedPermissions.length} permissions',
                                  style: Theme.of(context).textTheme.labelMedium,
                                ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          if (isFullAdmin)
                            Card(
                              color: Theme.of(context).colorScheme.primaryContainer.withValues(alpha: 0.4),
                              child: const Padding(
                                padding: EdgeInsets.all(14),
                                child: Row(
                                  children: [
                                    Icon(Icons.verified_user_outlined),
                                    SizedBox(width: 12),
                                    Expanded(
                                      child: Text(
                                        'Full Organization Admin has unrestricted access to every CRM module, including Users & Access.',
                                        style: TextStyle(fontWeight: FontWeight.w600),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            )
                          else
                            ...EduModule.values.map((mod) {
                              final modPerms = EduPermissions.permissionsFor(mod);
                              final modEnabled = selectedModules.contains(mod.id);
                              final selectedInMod = modPerms.where((p) => selectedPermissions.contains(p.id)).length;

                              return Card(
                                margin: const EdgeInsets.only(bottom: 10),
                                child: Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Checkbox(
                                            value: modEnabled,
                                            onChanged: (checked) {
                                              setS(() {
                                                if (checked == true) {
                                                  selectedModules.add(mod.id);
                                                  if (selectedInMod == 0 && modPerms.isNotEmpty) {
                                                    selectedPermissions.add(modPerms.first.id);
                                                  }
                                                } else {
                                                  selectedModules.remove(mod.id);
                                                  for (final p in modPerms) {
                                                    selectedPermissions.remove(p.id);
                                                  }
                                                }
                                              });
                                            },
                                          ),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment: CrossAxisAlignment.start,
                                              children: [
                                                Text(mod.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                                                Text(mod.subtitle, style: Theme.of(context).textTheme.bodySmall),
                                              ],
                                            ),
                                          ),
                                          TextButton(
                                            onPressed: () {
                                              setS(() {
                                                final allSelected = selectedInMod == modPerms.length;
                                                if (allSelected) {
                                                  selectedModules.remove(mod.id);
                                                  for (final p in modPerms) {
                                                    selectedPermissions.remove(p.id);
                                                  }
                                                } else {
                                                  selectedModules.add(mod.id);
                                                  for (final p in modPerms) {
                                                    selectedPermissions.add(p.id);
                                                  }
                                                }
                                              });
                                            },
                                            child: Text(selectedInMod == modPerms.length ? 'Clear All' : 'Select All'),
                                          ),
                                        ],
                                      ),
                                      if (modPerms.isNotEmpty) ...[
                                        const SizedBox(height: 6),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 6,
                                          children: modPerms.map((p) {
                                            final checked = selectedPermissions.contains(p.id);
                                            return FilterChip(
                                              label: Text(p.label, style: const TextStyle(fontSize: 12)),
                                              selected: checked,
                                              onSelected: (val) {
                                                setS(() {
                                                  if (val) {
                                                    selectedModules.add(mod.id);
                                                    selectedPermissions.add(p.id);
                                                  } else {
                                                    selectedPermissions.remove(p.id);
                                                  }
                                                });
                                              },
                                            );
                                          }).toList(),
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            }),
                        ],
                      ),
                    ),
                  ),
                  const Divider(height: 1),
                  Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
                        const SizedBox(width: 10),
                        FilledButton.icon(
                          icon: const Icon(Icons.save),
                          label: Text(isEdit ? 'Save Access' : 'Create User'),
                          onPressed: () async {
                            if (nameCtrl.text.trim().isEmpty ||
                                (!isEdit && (emailCtrl.text.trim().isEmpty || passwordCtrl.text.length < 6))) {
                              showAppSnack(context, 'Enter valid name, email, and password (6+ chars)', isError: true);
                              return;
                            }
                            try {
                              final api = ref.read(apiClientProvider);
                              if (isEdit) {
                                await api.patch('/organizations/users/${existing['id']}', data: {
                                  'fullName': nameCtrl.text.trim(),
                                  'role': selectedRole,
                                  'modules': selectedModules.toList(),
                                  'permissions': selectedPermissions.toList(),
                                  'phone': phoneCtrl.text.trim(),
                                });
                              } else {
                                await api.post('/organizations/users', data: {
                                  'fullName': nameCtrl.text.trim(),
                                  'email': emailCtrl.text.trim(),
                                  'password': passwordCtrl.text,
                                  'role': selectedRole,
                                  'modules': selectedModules.toList(),
                                  'permissions': selectedPermissions.toList(),
                                  if (phoneCtrl.text.trim().isNotEmpty) 'phone': phoneCtrl.text.trim(),
                                });
                              }
                              if (ctx.mounted) Navigator.pop(ctx);
                              await _load();
                              if (mounted) {
                                showAppSnack(context, isEdit ? 'User access updated' : 'User account created');
                              }
                            } catch (e) {
                              if (mounted) showAppSnack(context, e.toString(), isError: true);
                            }
                          },
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Future<void> _resetPasswordDialog(Map<String, dynamic> userRow) async {
    final passCtrl = TextEditingController();
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Reset Password — ${userRow['full_name']}'),
        content: SizedBox(
          width: 360,
          child: TextField(
            controller: passCtrl,
            obscureText: true,
            decoration: const InputDecoration(labelText: 'New Password (min 6 characters)'),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (passCtrl.text.length < 6) {
                showAppSnack(context, 'Password must be at least 6 characters', isError: true);
                return;
              }
              try {
                await ref
                    .read(apiClientProvider)
                    .post('/organizations/users/${userRow['id']}/reset-password', data: {'newPassword': passCtrl.text});
                if (ctx.mounted) Navigator.pop(ctx);
                if (mounted) showAppSnack(context, 'Password reset successfully');
              } catch (e) {
                if (mounted) showAppSnack(context, e.toString(), isError: true);
              }
            },
            child: const Text('Reset Password'),
          ),
        ],
      ),
    );
  }

  Future<void> _toggleActive(Map<String, dynamic> userRow) async {
    final currentlyActive = userRow['is_active'] == 1;
    try {
      await ref.read(apiClientProvider).patch('/organizations/users/${userRow['id']}', data: {
        'isActive': !currentlyActive,
      });
      await _load();
      if (mounted) {
        showAppSnack(context, currentlyActive ? 'User deactivated' : 'User activated');
      }
    } catch (e) {
      if (mounted) showAppSnack(context, e.toString(), isError: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final query = _searchCtrl.text.trim().toLowerCase();
    final filtered = _users.where((u) {
      if (query.isEmpty) return true;
      return u['full_name'].toString().toLowerCase().contains(query) ||
          u['email'].toString().toLowerCase().contains(query) ||
          u['role'].toString().toLowerCase().contains(query);
    }).toList();

    final activeCount = _users.where((u) => u['is_active'] == 1).length;
    final adminCount = _users.where((u) => u['role'] == 'org_admin').length;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionHeader(
          title: 'Users & Access',
          subtitle: 'Create staff accounts, assign CRM modules (HR, Fees, Admissions, Exams) & manage permissions',
          actions: [
            SizedBox(
              width: 240,
              child: TextField(
                controller: _searchCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'Search users...',
                  prefixIcon: Icon(Icons.search),
                ),
              ),
            ),
            FilledButton.icon(
              onPressed: () => _openUserAccessEditor(),
              icon: const Icon(Icons.person_add),
              label: const Text('Create User'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 10,
          runSpacing: 8,
          children: [
            Chip(avatar: const Icon(Icons.group_outlined, size: 17), label: Text('Total: ${_users.length}')),
            Chip(avatar: const Icon(Icons.check_circle_outline, size: 17), label: Text('Active: $activeCount')),
            Chip(avatar: const Icon(Icons.admin_panel_settings_outlined, size: 17), label: Text('Admins: $adminCount')),
          ],
        ),
        const SizedBox(height: 12),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : filtered.isEmpty
                  ? const EmptyState(icon: Icons.manage_accounts_outlined, message: 'No matching users found.')
                  : ListView.separated(
                      itemCount: filtered.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 10),
                      itemBuilder: (_, i) {
                        final u = filtered[i];
                        final modules = ((u['modules'] as List?) ?? []).map((e) => e.toString()).toList();
                        final perms = ((u['permissions'] as List?) ?? []).map((e) => e.toString()).toList();
                        final isActive = u['is_active'] == 1;
                        return Card(
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    CircleAvatar(child: Text('${u['full_name']}'[0])),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text('${u['full_name']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                                          Text('${u['email']} • ${perms.length} permissions', style: Theme.of(context).textTheme.bodySmall),
                                        ],
                                      ),
                                    ),
                                    StatusBadge('${u['role']}'),
                                    const SizedBox(width: 8),
                                    StatusBadge(isActive ? 'active' : 'suspended'),
                                  ],
                                ),
                                const SizedBox(height: 10),
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  children: modules.map((mId) {
                                    final mod = EduModule.fromId(mId);
                                    return Chip(
                                      visualDensity: VisualDensity.compact,
                                      label: Text(mod?.title ?? mId, style: const TextStyle(fontSize: 11)),
                                    );
                                  }).toList(),
                                ),
                                const SizedBox(height: 10),
                                Wrap(
                                  spacing: 8,
                                  children: [
                                    OutlinedButton.icon(
                                      onPressed: () => _openUserAccessEditor(existing: u),
                                      icon: const Icon(Icons.tune, size: 16),
                                      label: const Text('Edit Access & Permissions'),
                                    ),
                                    OutlinedButton.icon(
                                      onPressed: () => _resetPasswordDialog(u),
                                      icon: const Icon(Icons.key_outlined, size: 16),
                                      label: const Text('Reset Password'),
                                    ),
                                    TextButton.icon(
                                      onPressed: () => _toggleActive(u),
                                      icon: Icon(isActive ? Icons.block : Icons.check_circle_outline, size: 16),
                                      label: Text(isActive ? 'Deactivate' : 'Activate'),
                                    ),
                                  ],
                                ),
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
