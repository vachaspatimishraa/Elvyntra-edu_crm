import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import 'widgets/inquiry_workspace.dart';

class LeadsScreen extends ConsumerWidget {
  const LeadsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final canEdit = ref.watch(authProvider).user?.canManageLeads == true;
    return InquiryWorkspace(
      scope: 'leads',
      title: 'Leads CRM',
      subtitle: 'Capture inquiries, schedule counseling calls & promote qualified leads to Admissions',
      stages: const ['new', 'contacted', 'counseling_scheduled', 'lost'],
      defaultNewStage: 'new',
      createButtonLabel: 'New Lead',
      allowPromote: true,
      allowEnroll: false,
      canEdit: canEdit,
    );
  }
}
