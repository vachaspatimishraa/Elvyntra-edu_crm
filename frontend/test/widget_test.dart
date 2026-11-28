import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:elvyntra_educrm/core/auth/auth_models.dart';
import 'package:elvyntra_educrm/core/auth/auth_provider.dart';
import 'package:elvyntra_educrm/core/auth/edu_permissions.dart';
import 'package:elvyntra_educrm/core/branding/institution_vocabulary.dart';
import 'package:elvyntra_educrm/core/config/brand_config.g.dart';
import 'package:elvyntra_educrm/features/auth/login_screen.dart';
import 'package:elvyntra_educrm/features/users/users_and_access_screen.dart';
import 'package:elvyntra_educrm/shared/widgets/app_shell.dart';
import 'package:elvyntra_educrm/shared/widgets/date_time_picker_fields.dart';
import 'package:elvyntra_educrm/shared/widgets/pdf_generators.dart';

class _TestAuthNotifier extends AuthNotifier {
  final AuthState _seed;
  _TestAuthNotifier(this._seed);

  @override
  AuthState build() => _seed;

  @override
  Future<void> bootstrap() async {}
}

void main() {
  test('InstitutionVocabulary adapts labels for School vs College', () {
    const school = InstitutionVocabulary('school');
    expect(school.programLabel, 'Class / Grade');
    expect(school.cohortLabel, 'Section');
    expect(school.teacherLabel, 'Teacher');

    const college = InstitutionVocabulary('college');
    expect(college.programLabel, 'Course / Program');
    expect(college.cohortLabel, 'Semester / Batch');
    expect(college.teacherLabel, 'Faculty');
  });

  test('UserModel RBAC permissions enforce role boundaries', () {
    final teacher = UserModel.fromJson({
      'id': 'u1',
      'email': 't@school.edu',
      'fullName': 'Teacher',
      'role': 'teacher',
    });
    expect(teacher.canMarkStudentAttendance, isTrue);
    expect(teacher.canManageExams, isTrue);
    expect(teacher.canManageFees, isFalse);
    expect(teacher.canManageHr, isFalse);
    expect(teacher.canManageOrgs, isFalse);
    expect(teacher.canManageUsers, isFalse);

    final customHr = UserModel.fromJson({
      'id': 'u3',
      'email': 'hr@school.edu',
      'fullName': 'Custom HR',
      'role': 'staff',
      'modules': ['hr'],
      'permissions': [
        EduPermissions.employeesView,
        EduPermissions.employeesManage,
        EduPermissions.employeesDocsManage,
        EduPermissions.attendanceEmployeesManage,
        EduPermissions.leavesApprove,
        EduPermissions.payrollRun,
      ],
    });
    expect(customHr.canViewEmployees, isTrue);
    expect(customHr.canManageEmployeeDocs, isTrue);
    expect(customHr.canManageEmployeeAttendance, isTrue);
    expect(customHr.canManageHr, isTrue);
    expect(customHr.canManageFees, isFalse);
    expect(customHr.canManageUsers, isFalse);

    final admin = UserModel.fromJson({
      'id': 'u4',
      'email': 'admin@school.edu',
      'fullName': 'Org Admin',
      'role': 'org_admin',
    });
    expect(admin.isAdmin, isTrue);
    expect(admin.canManageUsers, isTrue);
    expect(admin.canManageOrgs, isFalse);
    expect(admin.canManageFees, isTrue);
    expect(admin.canManageHr, isTrue);

    final superAdmin = UserModel.fromJson({
      'id': 'u5',
      'email': 'superadmin@elvyntra.com',
      'fullName': 'Super Admin',
      'role': 'super_admin',
    });
    expect(superAdmin.isSuperAdmin, isTrue);
    expect(superAdmin.canManageUsers, isTrue);
    expect(superAdmin.canManageOrgs, isTrue);
  });

  test('BrandConfig and TenantBranding preserve dual-layer white-label metadata', () {
    expect(BrandConfig.companyName, 'Elvyntra');
    expect(BrandConfig.appName, 'Elvyntra EduCRM');
    expect(BrandConfig.poweredByText, 'Powered by Elvyntra');

    final tenant = TenantBranding.fromJson({
      'id': 'org-ucer',
      'code': 'UCER',
      'name': 'United Institute of Technology',
      'crmTitle': 'UCER CRM',
      'shortName': 'UTU / UCER',
      'institutionType': 'college',
      'primaryColor': '#0F766E',
      'accentColor': '#F59E0B',
      'showVendorBranding': true,
    });

    expect(tenant.crmTitle, 'UCER CRM');
    expect(tenant.vocab.isCollege, isTrue);
    expect(tenant.showVendorBranding, isTrue);
  });

  testWidgets('LoginScreen shows white-labeled title and Elvyntra footer', (tester) async {
    final seedState = AuthState(
      initialized: true,
      vendor: VendorBranding.defaults(),
      activeOrg: TenantBranding.fromJson({
        'id': 'org-ucer',
        'code': 'UCER',
        'name': 'United Institute of Technology',
        'crmTitle': 'UCER CRM',
        'institutionType': 'college',
        'showVendorBranding': true,
      }),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [authProvider.overrideWith(() => _TestAuthNotifier(seedState))],
        child: const MaterialApp(home: LoginScreen()),
      ),
    );

    expect(find.text('UCER CRM'), findsWidgets);
    expect(find.text('Powered by Elvyntra'), findsWidgets);
    expect(find.text('Sign In'), findsOneWidget);
  });

  testWidgets('AppShell hides fee & org tabs for teacher role', (tester) async {
    final seedState = AuthState(
      initialized: true,
      token: 'tok',
      vendor: VendorBranding.defaults(),
      user: UserModel.fromJson({
        'id': 'u1',
        'organizationId': 'org-sps',
        'email': 'teacher@springfield.edu',
        'fullName': 'Anil Nair',
        'role': 'teacher',
      }),
      activeOrg: TenantBranding.fromJson({
        'id': 'org-sps',
        'code': 'SPS',
        'name': 'Springfield Public School',
        'crmTitle': 'Springfield School CRM',
        'institutionType': 'school',
        'showVendorBranding': true,
      }),
    );

    tester.view.physicalSize = const Size(1280, 960);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [authProvider.overrideWith(() => _TestAuthNotifier(seedState))],
        child: const MaterialApp(
          home: AppShell(currentLocation: '/dashboard', child: Text('Dashboard Content')),
        ),
      ),
    );

    expect(find.text('Dashboard'), findsOneWidget);
    expect(find.text('Attendance'), findsOneWidget);
    expect(find.text('Fees & Receipts'), findsNothing);
    expect(find.text('Users & Access'), findsNothing);
    expect(find.text('Org & Branding'), findsNothing);
    expect(find.text('Powered by Elvyntra'), findsOneWidget);
  });

  testWidgets('UsersAndAccessScreen blocks non-admin users', (tester) async {
    final seedState = AuthState(
      initialized: true,
      token: 'tok',
      vendor: VendorBranding.defaults(),
      user: UserModel.fromJson({
        'id': 'u1',
        'organizationId': 'org-sps',
        'email': 'hr@springfield.edu',
        'fullName': 'Neha Verma',
        'role': 'hr_manager',
      }),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [authProvider.overrideWith(() => _TestAuthNotifier(seedState))],
        child: const MaterialApp(home: Scaffold(body: UsersAndAccessScreen())),
      ),
    );

    expect(find.textContaining('Access Restricted'), findsOneWidget);
  });

  testWidgets('AppShell shows Users & Access to org_admin but hides Org & Branding', (tester) async {
    final seedState = AuthState(
      initialized: true,
      token: 'tok',
      vendor: VendorBranding.defaults(),
      user: UserModel.fromJson({
        'id': 'u-admin',
        'organizationId': 'org-sps',
        'email': 'admin@springfield.edu',
        'fullName': 'Dr. Meera Kapoor',
        'role': 'org_admin',
      }),
      activeOrg: TenantBranding.fromJson({
        'id': 'org-sps',
        'code': 'SPS',
        'name': 'Springfield Public School',
        'crmTitle': 'Springfield School CRM',
        'institutionType': 'school',
        'showVendorBranding': true,
      }),
    );

    tester.view.physicalSize = const Size(1280, 960);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [authProvider.overrideWith(() => _TestAuthNotifier(seedState))],
        child: const MaterialApp(
          home: AppShell(currentLocation: '/dashboard', child: Text('Dashboard Content')),
        ),
      ),
    );

    expect(find.text('Leads CRM'), findsOneWidget);
    expect(find.text('Admissions'), findsOneWidget);
    expect(find.text('Users & Access'), findsOneWidget);
    expect(find.text('Org & Branding'), findsNothing);
  });

  testWidgets('Hybrid DatePickerField and TimePickerField support typing and pickers', (WidgetTester tester) async {
    final dateCtrl = TextEditingController();
    final timeCtrl = TextEditingController();
    addTearDown(() {
      dateCtrl.dispose();
      timeCtrl.dispose();
    });

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              DatePickerField(controller: dateCtrl, labelText: 'Due Date'),
              TimePickerField(controller: timeCtrl, labelText: 'Start Time'),
            ],
          ),
        ),
      ),
    );

    // Direct keyboard typing
    await tester.enterText(find.widgetWithText(TextField, 'Due Date'), '2026-12-01');
    expect(dateCtrl.text, '2026-12-01');

    await tester.enterText(find.widgetWithText(TextField, 'Start Time'), '09:30');
    expect(timeCtrl.text, '09:30');

    // Open Calendar picker
    await tester.tap(find.byIcon(Icons.calendar_month_outlined));
    await tester.pumpAndSettle();
    expect(find.byType(DatePickerDialog), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();

    // Open Clock picker
    await tester.tap(find.byIcon(Icons.access_time_outlined));
    await tester.pumpAndSettle();
    expect(find.byType(TimePickerDialog), findsOneWidget);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
  });

  test('PdfGenerators.buildReceiptFileName uses student name and invoice title', () {
    final name = PdfGenerators.buildReceiptFileName({
      'student_name': 'Aarav Sharma',
      'invoice_title': 'Term 1 / Tuition Fee',
      'receipt_no': 'RCPT-0001',
    });
    expect(name, 'Aarav_Sharma_-_Term_1_Tuition_Fee.pdf');
    expect(PdfGenerators.amountInWords(4500), 'Four Thousand Five Hundred Rupees Only');
  });
}
