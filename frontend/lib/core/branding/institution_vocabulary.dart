class InstitutionVocabulary {
  final String institutionType;

  const InstitutionVocabulary(this.institutionType);

  bool get isCollege => institutionType == 'college';
  bool get isBoth => institutionType == 'both';

  String get institutionBadge => isCollege
      ? 'College'
      : isBoth
          ? 'School & College'
          : 'School';

  String get programLabel => isCollege
      ? 'Course / Program'
      : isBoth
          ? 'Class / Course'
          : 'Class / Grade';

  String get programsPlural => isCollege
      ? 'Courses & Programs'
      : isBoth
          ? 'Classes & Courses'
          : 'Classes & Grades';

  String get cohortLabel => isCollege
      ? 'Semester / Batch'
      : isBoth
          ? 'Section / Semester'
          : 'Section';

  String get cohortsPlural => isCollege
      ? 'Semesters & Batches'
      : isBoth
          ? 'Sections & Semesters'
          : 'Sections';

  String get teacherLabel => isCollege ? 'Faculty' : 'Teacher';
  String get teachersPlural => isCollege ? 'Faculty Members' : 'Teachers';
  String get studentIdLabel => isCollege ? 'Enrollment / Roll No.' : 'Admission No.';
}
