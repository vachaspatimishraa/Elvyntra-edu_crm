import 'package:flutter/material.dart';
import '../branding/institution_vocabulary.dart';
import '../config/app_config.dart';
import '../config/brand_config.g.dart';
import '../theme/app_theme.dart';
import '../../shared/widgets/pdf_generators.dart';
import 'edu_permissions.dart';

class VendorBranding {
  final String companyName;
  final String productName;
  final String shortName;
  final bool showPoweredBy;
  final String poweredByText;

  const VendorBranding({
    required this.companyName,
    required this.productName,
    required this.shortName,
    required this.showPoweredBy,
    required this.poweredByText,
  });

  factory VendorBranding.defaults() => VendorBranding(
        companyName: BrandConfig.companyName,
        productName: AppConfig.baseAppName,
        shortName: BrandConfig.shortName,
        showPoweredBy: BrandConfig.showPoweredBy,
        poweredByText: BrandConfig.poweredByText,
      );

  factory VendorBranding.fromJson(Map<String, dynamic>? json) {
    if (json == null) return VendorBranding.defaults();
    return VendorBranding(
      companyName: json['companyName']?.toString() ?? BrandConfig.companyName,
      productName: json['productName']?.toString() ?? AppConfig.baseAppName,
      shortName: json['shortName']?.toString() ?? BrandConfig.shortName,
      showPoweredBy: json['showPoweredBy'] is bool
          ? json['showPoweredBy'] as bool
          : BrandConfig.showPoweredBy,
      poweredByText: json['poweredByText']?.toString() ?? BrandConfig.poweredByText,
    );
  }
}

class TenantBranding {
  final String id;
  final String code;
  final String name;
  final String crmTitle;
  final String shortName;
  final String institutionType;
  final String? affiliationBoard;
  final String? customDomain;
  final String? logoUrl;
  final Color primaryColor;
  final Color accentColor;
  final String? receiptFooter;
  final bool showVendorBranding;
  final String? email;
  final String? phone;
  final String? address;

  const TenantBranding({
    required this.id,
    required this.code,
    required this.name,
    required this.crmTitle,
    required this.shortName,
    required this.institutionType,
    this.affiliationBoard,
    this.customDomain,
    this.logoUrl,
    required this.primaryColor,
    required this.accentColor,
    this.receiptFooter,
    required this.showVendorBranding,
    this.email,
    this.phone,
    this.address,
  });

  factory TenantBranding.fromJson(Map<String, dynamic> json) {
    return TenantBranding(
      id: json['id']?.toString() ?? '',
      code: json['code']?.toString() ?? '',
      name: json['name']?.toString() ?? AppConfig.baseAppName,
      crmTitle: json['crmTitle']?.toString() ?? json['crm_title']?.toString() ?? AppConfig.baseAppName,
      shortName: json['shortName']?.toString() ?? json['short_name']?.toString() ?? '',
      institutionType: json['institutionType']?.toString() ?? json['institution_type']?.toString() ?? 'school',
      affiliationBoard: json['affiliationBoard']?.toString(),
      customDomain: json['customDomain']?.toString(),
      logoUrl: json['logoUrl']?.toString(),
      primaryColor: AppTheme.parseHex(
        json['primaryColor']?.toString(),
        fallback: const Color(BrandConfig.primaryColorHex),
      ),
      accentColor: AppTheme.parseHex(
        json['accentColor']?.toString(),
        fallback: const Color(BrandConfig.accentColorHex),
      ),
      receiptFooter: json['receiptFooter']?.toString(),
      showVendorBranding: json['showVendorBranding'] is bool
          ? json['showVendorBranding'] as bool
          : (json['show_vendor_branding'] ?? 1) == 1,
      email: json['email']?.toString(),
      phone: json['phone']?.toString(),
      address: json['address']?.toString(),
    );
  }

  InstitutionVocabulary get vocab => InstitutionVocabulary(institutionType);
}

class UserModel {
  final String id;
  final String? organizationId;
  final String? branchId;
  final String email;
  final String fullName;
  final String role;
  final Set<String> modules;
  final Set<String> permissions;
  final String? phone;

  const UserModel({
    required this.id,
    this.organizationId,
    this.branchId,
    required this.email,
    required this.fullName,
    required this.role,
    this.modules = const {},
    this.permissions = const {},
    this.phone,
  });

  factory UserModel.fromJson(Map<String, dynamic> json) {
    final rawRole = json['role']?.toString() ?? 'staff';
    final rawMods = ((json['modules'] as List?) ?? []).map((e) => e.toString()).toSet();
    final rawPerms = ((json['permissions'] as List?) ?? []).map((e) => e.toString()).toSet();

    // If caller didn't supply explicit modules/permissions (e.g., unit tests), derive from preset
    Set<String> resolvedMods = rawMods;
    Set<String> resolvedPerms = rawPerms;
    if (resolvedMods.isEmpty && resolvedPerms.isEmpty) {
      if (rawRole == 'super_admin' || rawRole == 'org_admin') {
        resolvedMods = EduModule.values.map((m) => m.id).toSet();
        resolvedPerms = EduPermissions.catalog.map((p) => p.id).toSet();
      } else {
        final preset = kRolePresets.where((p) => p.roleId == rawRole).firstOrNull;
        if (preset != null) {
          resolvedMods = preset.modules;
          resolvedPerms = preset.permissions;
        }
      }
    }

    return UserModel(
      id: json['id']?.toString() ?? '',
      organizationId: json['organizationId']?.toString(),
      branchId: json['branchId']?.toString(),
      email: json['email']?.toString() ?? '',
      fullName: json['fullName']?.toString() ?? '',
      role: rawRole,
      modules: resolvedMods,
      permissions: resolvedPerms,
      phone: json['phone']?.toString(),
    );
  }

  bool get isSuperAdmin => role == 'super_admin';
  bool get isOrgAdmin => role == 'org_admin';
  bool get isAdmin => isSuperAdmin || isOrgAdmin;
  bool get isAccountant => role == 'accountant';
  bool get isHrManager => role == 'hr_manager';
  bool get isTeacher => role == 'teacher';

  bool hasModule(EduModule module) => AccessPolicy.canAccessModule(this, module);
  bool hasPermission(String permission) => AccessPolicy.hasPermission(this, permission);

  bool get canManageUsers => isAdmin || hasPermission(EduPermissions.usersManage);
  bool get canManageOrgs => isSuperAdmin;
  bool get canManageAcademics => hasPermission(EduPermissions.academicsManage);
  bool get canViewAcademics => hasModule(EduModule.academics);
  bool get canManageLeads => hasPermission(EduPermissions.leadsManage);
  bool get canViewLeads => hasModule(EduModule.leads);
  bool get canPromoteLeads => hasPermission(EduPermissions.leadsPromote) || canManageLeads;
  bool get canManageAdmissions => hasPermission(EduPermissions.admissionsManage);
  bool get canViewAdmissions => hasModule(EduModule.admissions);
  bool get canManageStudents => hasPermission(EduPermissions.studentsManage);
  bool get canViewStudents => hasModule(EduModule.students);
  bool get canManageStudentDocs => hasPermission(EduPermissions.studentsDocsManage);
  bool get canVerifyStudentDocs => hasPermission(EduPermissions.studentsDocsVerify);
  bool get canManageFees => hasModule(EduModule.fees);
  bool get canManageEmployees => hasPermission(EduPermissions.employeesManage);
  bool get canViewEmployees =>
      hasPermission(EduPermissions.employeesView) || hasPermission(EduPermissions.employeesManage);
  bool get canManageEmployeeDocs => hasPermission(EduPermissions.employeesDocsManage);
  bool get canVerifyEmployeeDocs => hasPermission(EduPermissions.employeesDocsVerify);
  bool get canMarkStudentAttendance => hasPermission(EduPermissions.attendanceStudentsMark);
  bool get canViewStudentAttendance =>
      hasPermission(EduPermissions.attendanceStudentsView) || canMarkStudentAttendance;
  bool get canManageEmployeeAttendance => hasPermission(EduPermissions.attendanceEmployeesManage);
  bool get canViewEmployeeAttendance =>
      hasPermission(EduPermissions.attendanceEmployeesView) || canManageEmployeeAttendance;
  bool get canViewAttendance => canViewStudentAttendance || canViewEmployeeAttendance;
  bool get canManageHr =>
      hasPermission(EduPermissions.leavesApprove) || hasPermission(EduPermissions.payrollRun);
  bool get canViewPayroll =>
      hasPermission(EduPermissions.payrollView) || hasPermission(EduPermissions.payrollRun);
  bool get canAccessHrScreen =>
      canViewPayroll ||
      hasPermission(EduPermissions.leavesView) ||
      hasPermission(EduPermissions.leavesApply) ||
      hasPermission(EduPermissions.leavesApprove);
  bool get canManageExams =>
      hasPermission(EduPermissions.examsManage) || hasPermission(EduPermissions.examsMarksEnter);
  bool get canIssueCertificates => hasPermission(EduPermissions.certificatesIssue);
  bool get canAccessExamsScreen => hasModule(EduModule.exams);
}

class AuthState {
  final bool initialized;
  final bool loading;
  final String? token;
  final UserModel? user;
  final TenantBranding? activeOrg;
  final VendorBranding vendor;
  final List<TenantBranding> organizations;
  final List<Map<String, dynamic>> branches;
  final List<Map<String, dynamic>> sessions;
  final String? error;

  const AuthState({
    this.initialized = false,
    this.loading = false,
    this.token,
    this.user,
    this.activeOrg,
    required this.vendor,
    this.organizations = const [],
    this.branches = const [],
    this.sessions = const [],
    this.error,
  });

  bool get isAuthenticated => token != null && token!.isNotEmpty && user != null;

  String get effectiveTitle {
    if (AppConfig.overrideAppTitle.isNotEmpty) return AppConfig.overrideAppTitle;
    if (activeOrg != null && activeOrg!.crmTitle.isNotEmpty) return activeOrg!.crmTitle;
    return vendor.productName;
  }

  Color get effectivePrimaryColor =>
      activeOrg?.primaryColor ?? const Color(BrandConfig.primaryColorHex);

  Color get effectiveAccentColor =>
      activeOrg?.accentColor ?? const Color(BrandConfig.accentColorHex);

  bool get shouldShowVendorFooter =>
      vendor.showPoweredBy && (activeOrg?.showVendorBranding ?? true);

  InstitutionVocabulary get vocab =>
      activeOrg?.vocab ?? const InstitutionVocabulary('school');

  String? get activeSessionId {
    for (final s in sessions) {
      if (s['is_active'] == 1) return s['id']?.toString();
    }
    return sessions.isNotEmpty ? sessions.first['id']?.toString() : null;
  }

  String get activeSessionName {
    for (final s in sessions) {
      if (s['is_active'] == 1) return s['name']?.toString() ?? '';
    }
    return sessions.isNotEmpty ? sessions.first['name']?.toString() ?? '' : '';
  }

  PdfBrandingHeader get pdfHeader => PdfBrandingHeader(
        institutionName: activeOrg?.name ?? effectiveTitle,
        crmTitle: effectiveTitle,
        address: activeOrg?.address,
        phone: activeOrg?.phone,
        affiliationBoard: activeOrg?.affiliationBoard,
        receiptFooter: activeOrg?.receiptFooter,
        showVendorBranding: shouldShowVendorFooter,
        poweredByText: vendor.poweredByText,
      );

  AuthState copyWith({
    bool? initialized,
    bool? loading,
    String? token,
    UserModel? user,
    TenantBranding? activeOrg,
    VendorBranding? vendor,
    List<TenantBranding>? organizations,
    List<Map<String, dynamic>>? branches,
    List<Map<String, dynamic>>? sessions,
    String? error,
    bool clearSession = false,
  }) {
    if (clearSession) {
      return AuthState(
        initialized: initialized ?? this.initialized,
        loading: loading ?? false,
        token: null,
        user: null,
        activeOrg: activeOrg,
        vendor: vendor ?? this.vendor,
        organizations: const [],
        branches: const [],
        sessions: const [],
        error: error,
      );
    }
    return AuthState(
      initialized: initialized ?? this.initialized,
      loading: loading ?? this.loading,
      token: token ?? this.token,
      user: user ?? this.user,
      activeOrg: activeOrg ?? this.activeOrg,
      vendor: vendor ?? this.vendor,
      organizations: organizations ?? this.organizations,
      branches: branches ?? this.branches,
      sessions: sessions ?? this.sessions,
      error: error,
    );
  }
}
