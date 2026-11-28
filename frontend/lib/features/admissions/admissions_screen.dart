import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/auth_provider.dart';
import 'widgets/inquiry_workspace.dart';

class AdmissionsScreen extends ConsumerWidget {
  const AdmissionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final canEdit = ref.watch(authProvider).user?.canManageAdmissions == true;
    return InquiryWorkspace(
      scope: 'admissions',
      title: 'Admissions',
      subtitle: 'Review applications, approve admissions & enroll students with initial fee invoices',
      stages: const ['applied', 'approved', 'enrolled'],
      defaultNewStage: 'applied',
      createButtonLabel: 'New Application',
      allowPromote: false,
      allowEnroll: true,
      canEdit: canEdit,
    );
  }
}
