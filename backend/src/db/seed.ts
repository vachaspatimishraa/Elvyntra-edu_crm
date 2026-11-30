import bcrypt from 'bcryptjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { closeDb, getDb } from './connection.js';
import { runMigrations } from './migrate.js';
import { ROLE_PRESETS, ALL_MODULE_IDS, ALL_PERMISSION_IDS } from '../config/permissions.js';

const __filename = fileURLToPath(import.meta.url);

export function ensureDefaultAdminAccount(db: Database.Database = getDb()): void {
  const existingUser = db.prepare('SELECT id FROM users LIMIT 1').get();
  if (existingUser) {
    return;
  }

  if (process.env.NODE_ENV === 'production' && !process.env.INITIAL_ADMIN_PASSWORD?.trim()) {
    throw new Error(
      'SECURITY: INITIAL_ADMIN_PASSWORD must be explicitly configured before seeding the initial super_admin in production.',
    );
  }
  const email = (process.env.INITIAL_ADMIN_EMAIL?.trim() || 'elvyntra@gmail.com').toLowerCase();
  const password = process.env.INITIAL_ADMIN_PASSWORD || 'Admin123';
  const passwordHash = bcrypt.hashSync(password, 10);

  db.prepare(`
    INSERT INTO users (id, organization_id, branch_id, email, password_hash, full_name, role, modules_json, permissions_json, phone, is_active)
    VALUES (?, NULL, NULL, ?, ?, ?, 'super_admin', ?, ?, NULL, 1)
  `).run(
    'usr-super-admin',
    email,
    passwordHash,
    'Elvyntra Admin',
    JSON.stringify(ALL_MODULE_IDS),
    JSON.stringify(ALL_PERMISSION_IDS),
  );
}

export function seedDatabase(db: Database.Database = getDb()): void {
  const existingOrg = db.prepare('SELECT id FROM organizations LIMIT 1').get();
  if (existingOrg) {
    return;
  }

  const passwordHash = bcrypt.hashSync('Pass@1234', 10);

  const tx = db.transaction(() => {
    // 1. Organizations: Springfield Public School (school) & United Institute of Technology (college / UCER CRM)
    const insertOrg = db.prepare(`
      INSERT INTO organizations (
        id, name, code, crm_title, short_name, institution_type, affiliation_board,
        custom_domain, primary_color, accent_color, receipt_footer, show_vendor_branding,
        email, phone, address, website, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
    `);

    insertOrg.run(
      'org-sps',
      'Springfield Public School',
      'SPS',
      'Springfield School CRM',
      'SPS',
      'school',
      'CBSE Affiliation #2130456',
      'sps.elvyntra.local',
      '#1E40AF',
      '#0EA5E9',
      'Thank you for partnering with Springfield Public School.',
      1,
      'info@springfield.edu',
      '+91-98100-11223',
      '14 Knowledge Avenue, Sector 12, New Delhi',
      'https://springfield.edu',
    );

    insertOrg.run(
      'org-ucer',
      'United Institute of Technology',
      'UCER',
      'UCER CRM',
      'UTU / UCER',
      'college',
      'AICTE & United Technical University',
      'ucer.elvyntra.local',
      '#0F766E',
      '#F59E0B',
      'United Institute of Technology — Official Computerized Receipt',
      1,
      'registrar@ucer.edu',
      '+91-98390-44556',
      'Industrial Estate, Naini, Prayagraj',
      'https://ucer.edu',
    );

    // 2. Branches
    const insertBranch = db.prepare(`
      INSERT INTO branches (id, organization_id, name, code, is_main, phone, email, address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertBranch.run('br-sps-main', 'org-sps', 'Main Campus', 'SPS-MAIN', 1, '+91-98100-11223', 'main@springfield.edu', '14 Knowledge Avenue');
    insertBranch.run('br-ucer-main', 'org-ucer', 'Engineering Campus', 'UCER-ENG', 1, '+91-98390-44556', 'eng@ucer.edu', 'Naini Campus Block A');
    insertBranch.run('br-ucer-mgmt', 'org-ucer', 'Management Block', 'UCER-MGMT', 0, '+91-98390-44557', 'mgmt@ucer.edu', 'Naini Campus Block B');

    // 3. Academic Sessions
    const insertSession = db.prepare(`
      INSERT INTO academic_sessions (id, organization_id, name, start_date, end_date, is_active)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertSession.run('ses-sps-2026', 'org-sps', '2026-2027', '2026-04-01', '2027-03-31', 1);
    insertSession.run('ses-ucer-2026', 'org-ucer', '2026-2027', '2026-08-01', '2027-05-31', 1);

    // 4. Users across all RBAC roles (with canonical modules_json & permissions_json)
    const insertUser = db.prepare(`
      INSERT INTO users (id, organization_id, branch_id, email, password_hash, full_name, role, modules_json, permissions_json, phone, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const modsFor = (role: string) =>
      JSON.stringify(role === 'super_admin' || role === 'org_admin' ? ALL_MODULE_IDS : (ROLE_PRESETS[role]?.modules ?? []));
    const permsFor = (role: string) =>
      JSON.stringify(role === 'super_admin' || role === 'org_admin' ? ALL_PERMISSION_IDS : (ROLE_PRESETS[role]?.permissions ?? []));

    insertUser.run('usr-super', null, null, 'superadmin@elvyntra.com', passwordHash, 'Elvyntra Platform Admin', 'super_admin', modsFor('super_admin'), permsFor('super_admin'), '+91-90000-00001');

    // SPS Staff
    insertUser.run('usr-sps-admin', 'org-sps', 'br-sps-main', 'admin@springfield.edu', passwordHash, 'Dr. Meera Kapoor', 'org_admin', modsFor('org_admin'), permsFor('org_admin'), '+91-98100-10001');
    insertUser.run('usr-sps-acc', 'org-sps', 'br-sps-main', 'accounts@springfield.edu', passwordHash, 'Rakesh Sharma', 'accountant', modsFor('accountant'), permsFor('accountant'), '+91-98100-10002');
    insertUser.run('usr-sps-hr', 'org-sps', 'br-sps-main', 'hr@springfield.edu', passwordHash, 'Neha Verma', 'hr_manager', modsFor('hr_manager'), permsFor('hr_manager'), '+91-98100-10003');
    insertUser.run('usr-sps-tch', 'org-sps', 'br-sps-main', 'teacher@springfield.edu', passwordHash, 'Anil Nair', 'teacher', modsFor('teacher'), permsFor('teacher'), '+91-98100-10004');

    // UCER Staff
    insertUser.run('usr-ucer-admin', 'org-ucer', 'br-ucer-main', 'admin@ucer.edu', passwordHash, 'Prof. Arvind Mishra', 'org_admin', modsFor('org_admin'), permsFor('org_admin'), '+91-98390-20001');
    insertUser.run('usr-ucer-acc', 'org-ucer', 'br-ucer-main', 'accounts@ucer.edu', passwordHash, 'Sunita Tiwari', 'accountant', modsFor('accountant'), permsFor('accountant'), '+91-98390-20002');
    insertUser.run('usr-ucer-hr', 'org-ucer', 'br-ucer-main', 'hr@ucer.edu', passwordHash, 'Vikram Singh', 'hr_manager', modsFor('hr_manager'), permsFor('hr_manager'), '+91-98390-20003');
    insertUser.run('usr-ucer-tch', 'org-ucer', 'br-ucer-main', 'faculty@ucer.edu', passwordHash, 'Dr. Priya Saxena', 'teacher', modsFor('teacher'), permsFor('teacher'), '+91-98390-20004');

    // 5. Employees
    const insertEmp = db.prepare(`
      INSERT INTO employees (
        id, organization_id, branch_id, user_id, employee_code, first_name, last_name,
        email, phone, gender, department, designation, employee_type, employment_status,
        joining_date, qualification, specialization, bank_name, account_number_masked, ifsc_or_routing
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
    `);
    insertEmp.run('emp-sps-1', 'org-sps', 'br-sps-main', 'usr-sps-tch', 'SPS-EMP-001', 'Anil', 'Nair', 'teacher@springfield.edu', '+91-98100-10004', 'Male', 'Mathematics', 'Senior PGT Teacher', 'teaching', '2022-06-15', 'M.Sc., B.Ed.', 'Mathematics', 'HDFC Bank', 'XXXX-4421', 'HDFC0001234');
    insertEmp.run('emp-sps-2', 'org-sps', 'br-sps-main', 'usr-sps-acc', 'SPS-EMP-002', 'Rakesh', 'Sharma', 'accounts@springfield.edu', '+91-98100-10002', 'Male', 'Accounts', 'Senior Accountant', 'non_teaching', '2021-04-01', 'M.Com., CA Inter', 'Finance', 'ICICI Bank', 'XXXX-8812', 'ICIC0000412');
    insertEmp.run('emp-sps-3', 'org-sps', 'br-sps-main', 'usr-sps-hr', 'SPS-EMP-003', 'Neha', 'Verma', 'hr@springfield.edu', '+91-98100-10003', 'Female', 'Human Resources', 'HR Manager', 'non_teaching', '2023-01-10', 'MBA HR', 'People Operations', 'SBI', 'XXXX-2901', 'SBIN0001020');

    insertEmp.run('emp-ucer-1', 'org-ucer', 'br-ucer-main', 'usr-ucer-tch', 'UCER-FAC-001', 'Priya', 'Saxena', 'faculty@ucer.edu', '+91-98390-20004', 'Female', 'Computer Science', 'Associate Professor', 'teaching', '2020-08-10', 'Ph.D. CSE', 'Distributed Systems', 'SBI', 'XXXX-7741', 'SBIN0004501');
    insertEmp.run('emp-ucer-2', 'org-ucer', 'br-ucer-main', 'usr-ucer-acc', 'UCER-ADM-002', 'Sunita', 'Tiwari', 'accounts@ucer.edu', '+91-98390-20002', 'Female', 'Finance & Bursar', 'Chief Accounts Officer', 'non_teaching', '2019-07-01', 'M.Com.', 'College Accounting', 'Axis Bank', 'XXXX-3119', 'UTIB0000912');

    // Salary structures
    const insertSalary = db.prepare(`
      INSERT INTO salary_structures (id, organization_id, employee_id, basic_salary, hra, allowances, pf_deduction, tax_deduction, other_deductions, effective_from)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-04-01')
    `);
    insertSalary.run('sal-sps-1', 'org-sps', 'emp-sps-1', 42000, 12000, 6000, 3600, 1500, 0);
    insertSalary.run('sal-sps-2', 'org-sps', 'emp-sps-2', 36000, 10000, 4000, 3000, 800, 0);
    insertSalary.run('sal-sps-3', 'org-sps', 'emp-sps-3', 45000, 13000, 5000, 3600, 2000, 0);
    insertSalary.run('sal-ucer-1', 'org-ucer', 'emp-ucer-1', 75000, 22000, 12000, 5400, 6500, 0);
    insertSalary.run('sal-ucer-2', 'org-ucer', 'emp-ucer-2', 48000, 14000, 6000, 3600, 2500, 0);

    // 6. Programs & Cohorts
    const insertProgram = db.prepare(`
      INSERT INTO academic_programs (id, organization_id, branch_id, name, code, program_kind, duration_label, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertProgram.run('prg-sps-9', 'org-sps', 'br-sps-main', 'Grade 9', 'G9', 'school_class', '1 Academic Year', 9);
    insertProgram.run('prg-sps-10', 'org-sps', 'br-sps-main', 'Grade 10', 'G10', 'school_class', '1 Academic Year', 10);
    insertProgram.run('prg-ucer-cse', 'org-ucer', 'br-ucer-main', 'B.Tech Computer Science', 'BTECH-CSE', 'college_course', '4 Years / 8 Semesters', 1);
    insertProgram.run('prg-ucer-bba', 'org-ucer', 'br-ucer-mgmt', 'BBA Management', 'BBA', 'college_course', '3 Years / 6 Semesters', 2);

    const insertCohort = db.prepare(`
      INSERT INTO academic_cohorts (id, organization_id, session_id, program_id, name, cohort_kind, capacity, class_teacher_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertCohort.run('coh-sps-10a', 'org-sps', 'ses-sps-2026', 'prg-sps-10', 'Section A', 'section', 45, 'emp-sps-1');
    insertCohort.run('coh-sps-9a', 'org-sps', 'ses-sps-2026', 'prg-sps-9', 'Section A', 'section', 45, 'emp-sps-1');
    insertCohort.run('coh-ucer-cse3', 'org-ucer', 'ses-ucer-2026', 'prg-ucer-cse', 'Semester 3 - Batch 2025', 'semester_batch', 60, 'emp-ucer-1');
    insertCohort.run('coh-ucer-bba1', 'org-ucer', 'ses-ucer-2026', 'prg-ucer-bba', 'Semester 1 - Batch 2026', 'semester_batch', 60, 'emp-ucer-1');

    // 7. Subjects & Timetable
    const insertSubj = db.prepare(`
      INSERT INTO subjects (id, organization_id, program_id, cohort_id, name, code, credits, subject_type, teacher_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertSubj.run('sub-sps-math', 'org-sps', 'prg-sps-10', 'coh-sps-10a', 'Mathematics', 'MATH-10', 1, 'core', 'emp-sps-1');
    insertSubj.run('sub-sps-sci', 'org-sps', 'prg-sps-10', 'coh-sps-10a', 'Science', 'SCI-10', 1, 'core', 'emp-sps-1');
    insertSubj.run('sub-ucer-dsa', 'org-ucer', 'prg-ucer-cse', 'coh-ucer-cse3', 'Data Structures & Algorithms', 'CS301', 4, 'core', 'emp-ucer-1');
    insertSubj.run('sub-ucer-dbms', 'org-ucer', 'prg-ucer-cse', 'coh-ucer-cse3', 'Database Management Systems', 'CS302', 4, 'core', 'emp-ucer-1');

    const insertSlot = db.prepare(`
      INSERT INTO timetable_slots (id, organization_id, session_id, cohort_id, subject_id, teacher_id, day_of_week, start_time, end_time, room_no)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertSlot.run('tt-sps-1', 'org-sps', 'ses-sps-2026', 'coh-sps-10a', 'sub-sps-math', 'emp-sps-1', 'Mon', '09:00', '09:50', 'Room 101');
    insertSlot.run('tt-sps-2', 'org-sps', 'ses-sps-2026', 'coh-sps-10a', 'sub-sps-sci', 'emp-sps-1', 'Mon', '10:00', '10:50', 'Lab 1');
    insertSlot.run('tt-ucer-1', 'org-ucer', 'ses-ucer-2026', 'coh-ucer-cse3', 'sub-ucer-dsa', 'emp-ucer-1', 'Mon', '09:30', '10:30', 'CS-LH-2');

    // 8. Students & Guardians
    const insertStudent = db.prepare(`
      INSERT INTO students (
        id, organization_id, branch_id, session_id, program_id, cohort_id,
        admission_no, roll_no, first_name, last_name, dob, gender, blood_group,
        email, phone, address, city, state, admission_date, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
    `);
    insertStudent.run('stu-sps-1', 'org-sps', 'br-sps-main', 'ses-sps-2026', 'prg-sps-10', 'coh-sps-10a', 'SPS-2026-001', '101', 'Aarav', 'Patel', '2011-05-14', 'Male', 'O+', 'aarav.patel@student.sps', '+91-98111-22001', '42 Green Park', 'New Delhi', 'Delhi', '2026-04-02');
    insertStudent.run('stu-sps-2', 'org-sps', 'br-sps-main', 'ses-sps-2026', 'prg-sps-10', 'coh-sps-10a', 'SPS-2026-002', '102', 'Ananya', 'Rao', '2011-09-21', 'Female', 'A+', 'ananya.rao@student.sps', '+91-98111-22002', '18 Vasant Vihar', 'New Delhi', 'Delhi', '2026-04-03');

    insertStudent.run('stu-ucer-1', 'org-ucer', 'br-ucer-main', 'ses-ucer-2026', 'prg-ucer-cse', 'coh-ucer-cse3', 'UCER-2025-101', '25CSE01', 'Rohan', 'Gupta', '2006-11-08', 'Male', 'B+', 'rohan.gupta@ucer.edu', '+91-98391-33001', '22 Civil Lines', 'Prayagraj', 'UP', '2025-08-12');
    insertStudent.run('stu-ucer-2', 'org-ucer', 'br-ucer-main', 'ses-ucer-2026', 'prg-ucer-cse', 'coh-ucer-cse3', 'UCER-2025-102', '25CSE02', 'Ishita', 'Dubey', '2007-02-19', 'Female', 'AB+', 'ishita.dubey@ucer.edu', '+91-98391-33002', '9 Tagore Town', 'Prayagraj', 'UP', '2025-08-12');

    const insertGuardian = db.prepare(`
      INSERT INTO student_guardians (id, organization_id, student_id, full_name, relation, phone, email, occupation, is_primary)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    insertGuardian.run('grd-sps-1', 'org-sps', 'stu-sps-1', 'Suresh Patel', 'Father', '+91-98111-22000', 'suresh.patel@mail.com', 'Architect');
    insertGuardian.run('grd-sps-2', 'org-sps', 'stu-sps-2', 'Kavita Rao', 'Mother', '+91-98111-22009', 'kavita.rao@mail.com', 'Physician');
    insertGuardian.run('grd-ucer-1', 'org-ucer', 'stu-ucer-1', 'Manoj Gupta', 'Father', '+91-98391-33000', 'manoj.gupta@mail.com', 'Business');
    insertGuardian.run('grd-ucer-2', 'org-ucer', 'stu-ucer-2', 'Rekha Dubey', 'Mother', '+91-98391-33009', 'rekha.dubey@mail.com', 'Lecturer');

    // 9. Admission Inquiries
    const insertInquiry = db.prepare(`
      INSERT INTO admission_inquiries (
        id, organization_id, branch_id, target_session_id, target_program_id, inquiry_no,
        applicant_name, guardian_name, phone, email, source, stage, assigned_counselor_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertInquiry.run('inq-sps-1', 'org-sps', 'br-sps-main', 'ses-sps-2026', 'prg-sps-9', 'INQ-2026-001', 'Kabir Malhotra', 'Rajesh Malhotra', '+91-98119-44001', 'rajesh.m@mail.com', 'walk_in', 'approved', 'usr-sps-admin', 'Transferring from Mumbai; documents ready.');
    insertInquiry.run('inq-sps-2', 'org-sps', 'br-sps-main', 'ses-sps-2026', 'prg-sps-10', 'INQ-2026-002', 'Diya Menon', 'Smita Menon', '+91-98119-44002', 'smita.m@mail.com', 'website', 'counseling_scheduled', 'usr-sps-admin', 'Scheduled campus tour on Monday.');
    insertInquiry.run('inq-ucer-1', 'org-ucer', 'br-ucer-main', 'ses-ucer-2026', 'prg-ucer-cse', 'UCER-INQ-001', 'Aditya Joshi', 'Prakash Joshi', '+91-98395-55001', 'aditya.j@mail.com', 'referral', 'approved', 'usr-ucer-admin', 'Cleared JEE counseling round; ready to enroll.');

    // 10. Fee Heads, Structures, Invoices & Payments
    const insertHead = db.prepare('INSERT INTO fee_heads (id, organization_id, name, code, description) VALUES (?, ?, ?, ?, ?)');
    insertHead.run('fh-sps-tui', 'org-sps', 'Tuition Fee', 'TUITION', 'Quarterly academic tuition');
    insertHead.run('fh-sps-lab', 'org-sps', 'Science & Computer Lab', 'LAB', 'Annual lab fee');
    insertHead.run('fh-ucer-tui', 'org-ucer', 'Semester Tuition Fee', 'SEM-TUI', 'B.Tech semester tuition');
    insertHead.run('fh-ucer-exam', 'org-ucer', 'University Exam Fee', 'UNI-EXAM', 'Semester examination fee');

    const insertStruct = db.prepare(`
      INSERT INTO fee_structures (id, organization_id, session_id, program_id, cohort_id, name, frequency, total_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertStruct.run('fs-sps-10', 'org-sps', 'ses-sps-2026', 'prg-sps-10', 'coh-sps-10a', 'Grade 10 Quarterly Tuition', 'quarterly', 18000);
    insertStruct.run('fs-ucer-cse', 'org-ucer', 'ses-ucer-2026', 'prg-ucer-cse', 'coh-ucer-cse3', 'B.Tech CSE Semester 3 Fee', 'semester', 55000);

    const insertStructItem = db.prepare('INSERT INTO fee_structure_items (id, structure_id, fee_head_id, amount) VALUES (?, ?, ?, ?)');
    insertStructItem.run('fsi-sps-1', 'fs-sps-10', 'fh-sps-tui', 15000);
    insertStructItem.run('fsi-sps-2', 'fs-sps-10', 'fh-sps-lab', 3000);
    insertStructItem.run('fsi-ucer-1', 'fs-ucer-cse', 'fh-ucer-tui', 50000);
    insertStructItem.run('fsi-ucer-2', 'fs-ucer-cse', 'fh-ucer-exam', 5000);

    const insertInv = db.prepare(`
      INSERT INTO fee_invoices (id, organization_id, student_id, session_id, structure_id, invoice_no, title, due_date, total_amount, discount_amount, fine_amount, paid_amount, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `);
    insertInv.run('inv-sps-1', 'org-sps', 'stu-sps-1', 'ses-sps-2026', 'fs-sps-10', 'INV-2026-0001', 'Q1 Grade 10 Fee', '2026-04-30', 18000, 0, 18000, 'paid', 'usr-sps-acc');
    insertInv.run('inv-sps-2', 'org-sps', 'stu-sps-2', 'ses-sps-2026', 'fs-sps-10', 'INV-2026-0002', 'Q1 Grade 10 Fee', '2026-04-30', 18000, 2000, 6000, 'partial', 'usr-sps-acc');
    insertInv.run('inv-ucer-1', 'org-ucer', 'stu-ucer-1', 'ses-ucer-2026', 'fs-ucer-cse', 'UCER-INV-0001', 'Semester 3 Tuition & Exam Fee', '2026-09-15', 55000, 5000, 25000, 'partial', 'usr-ucer-acc');
    insertInv.run('inv-ucer-2', 'org-ucer', 'stu-ucer-2', 'ses-ucer-2026', 'fs-ucer-cse', 'UCER-INV-0002', 'Semester 3 Tuition & Exam Fee', '2026-09-15', 55000, 0, 0, 'overdue', 'usr-ucer-acc');

    const insertPay = db.prepare(`
      INSERT INTO fee_payments (id, organization_id, invoice_id, student_id, receipt_no, amount, payment_mode, transaction_ref, remarks, collected_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertPay.run('pay-sps-1', 'org-sps', 'inv-sps-1', 'stu-sps-1', 'RCPT-2026-0001', 18000, 'upi', 'UPI-9921048', 'Full Q1 payment', 'usr-sps-acc');
    insertPay.run('pay-sps-2', 'org-sps', 'inv-sps-2', 'stu-sps-2', 'RCPT-2026-0002', 6000, 'cash', null, 'Initial installment', 'usr-sps-acc');
    insertPay.run('pay-ucer-1', 'org-ucer', 'inv-ucer-1', 'stu-ucer-1', 'UCER-RCPT-0001', 25000, 'bank_transfer', 'NEFT-774129', 'Part semester payment', 'usr-ucer-acc');

    // 11. Leave Types & Balances
    const insertLt = db.prepare('INSERT INTO leave_types (id, organization_id, name, code, annual_quota, is_paid) VALUES (?, ?, ?, ?, ?, ?)');
    insertLt.run('lt-sps-cl', 'org-sps', 'Casual Leave', 'CL', 12, 1);
    insertLt.run('lt-sps-sl', 'org-sps', 'Sick Leave', 'SL', 10, 1);
    insertLt.run('lt-sps-lop', 'org-sps', 'Loss of Pay (Unpaid)', 'LOP', 30, 0);
    insertLt.run('lt-ucer-cl', 'org-ucer', 'Casual Leave', 'CL', 12, 1);
    insertLt.run('lt-ucer-lop', 'org-ucer', 'Loss of Pay (Unpaid)', 'LOP', 30, 0);

    const insertLb = db.prepare('INSERT INTO leave_balances (id, organization_id, employee_id, leave_type_id, year, allocated_days, used_days) VALUES (?, ?, ?, ?, 2026, ?, 0)');
    insertLb.run('lb-sps-1', 'org-sps', 'emp-sps-1', 'lt-sps-cl', 12);
    insertLb.run('lb-sps-2', 'org-sps', 'emp-sps-1', 'lt-sps-sl', 10);
    insertLb.run('lb-ucer-1', 'org-ucer', 'emp-ucer-1', 'lt-ucer-cl', 12);

    // 12. Sample Exam & Marks
    db.prepare(`INSERT INTO exams (id, organization_id, session_id, cohort_id, name, exam_type, start_date, end_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
      'ex-sps-mid', 'org-sps', 'ses-sps-2026', 'coh-sps-10a', 'Mid-Term Examination 2026', 'mid_term', '2026-09-10', '2026-09-20',
    );
    db.prepare(`INSERT INTO exam_subjects (id, exam_id, subject_id, exam_date, max_marks, passing_marks) VALUES (?, ?, ?, ?, ?, ?)`).run(
      'exs-sps-math', 'ex-sps-mid', 'sub-sps-math', '2026-09-10', 100, 35,
    );
    db.prepare(`INSERT INTO exam_marks (id, organization_id, exam_id, subject_id, student_id, marks_obtained, is_absent, grade, entered_by) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
      'em-sps-1', 'org-sps', 'ex-sps-mid', 'sub-sps-math', 'stu-sps-1', 92, 'A+', 'usr-sps-tch',
    );

    // 13. Notices
    const insertNotice = db.prepare(`
      INSERT INTO notices (id, organization_id, branch_id, title, body, audience, priority, is_pinned, published_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertNotice.run('not-sps-1', 'org-sps', 'br-sps-main', 'Parent-Teacher Meeting Scheduled', 'PTM for Grades 9 & 10 will be held this Saturday from 9:30 AM to 1:00 PM.', 'all', 'important', 1, 'usr-sps-admin');
    insertNotice.run('not-ucer-1', 'org-ucer', 'br-ucer-main', 'Semester 3 Registration & Fee Deadline', 'All B.Tech CSE students must complete document verification and clear semester dues before exam form submission.', 'all', 'urgent', 1, 'usr-ucer-admin');
  });

  tx();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  runMigrations();
  seedDatabase();
  console.log('Database seeded successfully.');
  closeDb();
}
