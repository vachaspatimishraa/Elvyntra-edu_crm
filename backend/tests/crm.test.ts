import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { closeDb, createDatabase, setDbForTesting } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedDatabase } from '../src/db/seed.js';

describe('Elvyntra EduCRM Backend API', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'elvyntra-educrm-test-'));
  const tmpDbPath = path.join(tmpDir, 'test.db');
  const tmpUploadsDir = path.join(tmpDir, 'uploads');
  let app: ReturnType<typeof createApp>;

  let superToken = '';
  let spsAdminToken = '';
  let spsAccToken = '';
  let spsHrToken = '';
  let spsTeacherToken = '';
  let ucerAdminToken = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    env.uploadDir = tmpUploadsDir;
    fs.mkdirSync(tmpUploadsDir, { recursive: true });

    const db = createDatabase(tmpDbPath);
    setDbForTesting(db);
    runMigrations(db);
    seedDatabase(db);

    app = createApp();

    const login = async (email: string) => {
      const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'Pass@1234' });
      expect(res.status).toBe(200);
      return res.body.token as string;
    };

    superToken = await login('superadmin@elvyntra.com');
    spsAdminToken = await login('admin@springfield.edu');
    spsAccToken = await login('accounts@springfield.edu');
    spsHrToken = await login('hr@springfield.edu');
    spsTeacherToken = await login('teacher@springfield.edu');
    ucerAdminToken = await login('admin@ucer.edu');
  });

  afterAll(() => {
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns health and dual-layer white-label branding', async () => {
    const health = await request(app).get('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.body.vendor).toBe('Elvyntra');

    const ucerBrand = await request(app).get('/api/v1/branding?orgCode=UCER');
    expect(ucerBrand.status).toBe(200);
    expect(ucerBrand.body.vendor.companyName).toBe('Elvyntra');
    expect(ucerBrand.body.vendor.showPoweredBy).toBe(true);
    expect(ucerBrand.body.tenant.crmTitle).toBe('UCER CRM');
    expect(ucerBrand.body.tenant.institutionType).toBe('college');
  });

  it('enforces multi-tenant isolation while allowing super_admin switching', async () => {
    const spsStudents = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(spsStudents.status).toBe(200);
    expect(spsStudents.body.items.every((s: { organization_id: string }) => s.organization_id === 'org-sps')).toBe(true);

    const spoofAttempt = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .set('X-Organization-Id', 'org-ucer');
    expect(spoofAttempt.status).toBe(403);

    const superUcer = await request(app)
      .get('/api/v1/students')
      .set('Authorization', `Bearer ${superToken}`)
      .set('X-Organization-Id', 'org-ucer');
    expect(superUcer.status).toBe(200);
    expect(superUcer.body.items.some((s: { first_name: string }) => s.first_name === 'Rohan')).toBe(true);

    const crossDoc = await request(app)
      .get('/api/v1/students/stu-ucer-1')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(crossDoc.status).toBe(404);
  });

  it('enforces RBAC across teacher, accountant, and hr_manager roles', async () => {
    const teacherFee = await request(app)
      .post('/api/v1/fees/invoices')
      .set('Authorization', `Bearer ${spsTeacherToken}`)
      .send({ studentId: 'stu-sps-1', title: 'Test', dueDate: '2026-12-01', totalAmount: 500 });
    expect(teacherFee.status).toBe(403);

    const accPayroll = await request(app)
      .post('/api/v1/hr/payroll/runs')
      .set('Authorization', `Bearer ${spsAccToken}`)
      .send({ month: 8, year: 2026 });
    expect(accPayroll.status).toBe(403);

    const hrPayment = await request(app)
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({ invoiceId: 'inv-sps-2', amount: 100, paymentMode: 'cash' });
    expect(hrPayment.status).toBe(403);

    // UCER admin still works cleanly in its own org
    const ucerDash = await request(app)
      .get('/api/v1/dashboard/summary')
      .set('Authorization', `Bearer ${ucerAdminToken}`);
    expect(ucerDash.status).toBe(200);
    expect(ucerDash.body.kpis.activeStudents).toBeGreaterThanOrEqual(2);
  });

  it('converts an admission inquiry atomically into an enrolled student', async () => {
    const conv = await request(app)
      .post('/api/v1/admissions/inquiries/inq-sps-1/convert')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ cohortId: 'coh-sps-9a', gender: 'Male' });

    expect(conv.status).toBe(201);
    expect(conv.body.inquiry.stage).toBe('enrolled');
    expect(conv.body.student.first_name).toBe('Kabir');
    expect(conv.body.student.cohort_id).toBe('coh-sps-9a');
  });

  it('manages student document upload, verification, authenticated download, and deletion', async () => {
    const uploadRes = await request(app)
      .post('/api/v1/documents/upload')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .field('entityType', 'student')
      .field('entityId', 'stu-sps-1')
      .field('docType', 'birth_certificate')
      .field('title', 'Aarav Birth Certificate')
      .attach('file', Buffer.from('%PDF-1.4\n%Test PDF\n'), {
        filename: 'birth_cert.pdf',
        contentType: 'application/pdf',
      });

    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.item.id as string;
    const storedPath = uploadRes.body.item.stored_path as string;
    expect(uploadRes.body.item.verification_status).toBe('pending');
    expect(fs.existsSync(storedPath)).toBe(true);

    const verifyRes = await request(app)
      .patch(`/api/v1/documents/${docId}/verify`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ status: 'verified' });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.item.verification_status).toBe('verified');

    const dlRes = await request(app)
      .get(`/api/v1/documents/${docId}/download`)
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(dlRes.status).toBe(200);

    const delRes = await request(app)
      .delete(`/api/v1/documents/${docId}`)
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(storedPath)).toBe(false);
  });

  it('enforces fee payment bounds, sequential receipts, and invoice transitions', async () => {
    // inv-sps-2: total 18000, discount 2000, paid 6000 -> remaining balance = 10000
    const overpay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${spsAccToken}`)
      .send({ invoiceId: 'inv-sps-2', amount: 12000, paymentMode: 'upi' });
    expect(overpay.status).toBe(400);

    const partPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${spsAccToken}`)
      .send({ invoiceId: 'inv-sps-2', amount: 4000, paymentMode: 'upi', transactionRef: 'UPI-11' });
    expect(partPay.status).toBe(201);
    expect(partPay.body.invoice.status).toBe('partial');

    const finalPay = await request(app)
      .post('/api/v1/fees/payments')
      .set('Authorization', `Bearer ${spsAccToken}`)
      .send({ invoiceId: 'inv-sps-2', amount: 6000, paymentMode: 'cash' });
    expect(finalPay.status).toBe(201);
    expect(finalPay.body.invoice.status).toBe('paid');
    expect(finalPay.body.payment.receipt_no).toMatch(/^RCPT-\d{4}-\d{4}$/);

    const receipt = await request(app)
      .get(`/api/v1/fees/payments/${finalPay.body.payment.id}/receipt`)
      .set('Authorization', `Bearer ${spsAccToken}`);
    expect(receipt.status).toBe(200);
    expect(receipt.body.branding.tenant.crmTitle).toBe('Springfield School CRM');
  });

  it('rejects overlapping timetable slots', async () => {
    const conflict = await request(app)
      .post('/api/v1/academics/timetable')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        sessionId: 'ses-sps-2026',
        cohortId: 'coh-sps-9a',
        subjectId: 'sub-sps-math',
        teacherId: 'emp-sps-1', // already teaching coh-sps-10a Mon 09:00-09:50
        dayOfWeek: 'Mon',
        startTime: '09:15',
        endTime: '09:45',
        roomNo: 'Room 201',
      });
    expect(conflict.status).toBe(409);
  });

  it('syncs approved unpaid leave with employee attendance and payroll LOP deduction', async () => {
    // Teacher applies for 2 days unpaid LOP leave in October 2026
    const leaveReq = await request(app)
      .post('/api/v1/hr/leaves')
      .set('Authorization', `Bearer ${spsTeacherToken}`)
      .send({
        leaveTypeId: 'lt-sps-lop',
        startDate: '2026-10-05',
        endDate: '2026-10-06',
        daysCount: 2,
        reason: 'Personal travel',
      });
    expect(leaveReq.status).toBe(201);

    const approve = await request(app)
      .patch(`/api/v1/hr/leaves/${leaveReq.body.item.id}/decision`)
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({ decision: 'approved' });
    expect(approve.status).toBe(200);

    const payroll = await request(app)
      .post('/api/v1/hr/payroll/runs')
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({ month: 10, year: 2026, workingDays: 26 });
    expect(payroll.status).toBe(201);

    const teacherSlip = payroll.body.item.items.find(
      (i: { employee_id: string }) => i.employee_id === 'emp-sps-1',
    );
    expect(teacherSlip.lop_days).toBe(2);
    expect(teacherSlip.lop_deduction).toBeGreaterThan(0);
    expect(teacherSlip.net_pay).toBeLessThan(teacherSlip.gross_pay);
  });

  it('records exam marks, grades, report card, and certificates', async () => {
    const marks = await request(app)
      .post('/api/v1/exams/ex-sps-mid/marks/bulk')
      .set('Authorization', `Bearer ${spsTeacherToken}`)
      .send({
        subjectId: 'sub-sps-math',
        entries: [{ studentId: 'stu-sps-2', marksObtained: 84 }],
      });
    expect(marks.status).toBe(201);

    const card = await request(app)
      .get('/api/v1/exams/report-card?examId=ex-sps-mid&studentId=stu-sps-2')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(card.status).toBe(200);
    expect(card.body.subjects[0].grade).toBe('A');
    expect(card.body.summary.result).toBe('PASS');

    const cert = await request(app)
      .post('/api/v1/exams/certificates')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ studentId: 'stu-sps-1', certType: 'bonafide', purpose: 'Passport application' });
    expect(cert.status).toBe(201);
    expect(cert.body.item.certificate_no).toMatch(/^CERT-\d{4}-\d{4}$/);
  });

  it('allows org_admin to create custom-permission users and dynamically update module access', async () => {
    const catalog = await request(app)
      .get('/api/v1/organizations/permissions-catalog')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(catalog.status).toBe(200);
    expect(catalog.body.modules.some((m: { id: string }) => m.id === 'hr')).toBe(true);

    const createUser = await request(app)
      .post('/api/v1/organizations/users')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        fullName: 'Priya HR Custom',
        email: 'priya.custom@springfield.edu',
        password: 'Initial@123',
        role: 'staff',
        modules: ['hr'],
        permissions: [
          'employees.view',
          'employees.manage',
          'employees.documents.manage',
          'employees.documents.verify',
          'attendance.employees.view',
          'attendance.employees.manage',
          'leaves.view',
          'leaves.approve',
          'payroll.view',
          'payroll.run',
        ],
      });
    expect(createUser.status).toBe(201);
    const customUserId = createUser.body.item.id as string;
    expect(createUser.body.item.modules).toEqual(['hr']);

    const customLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'priya.custom@springfield.edu', password: 'Initial@123' });
    expect(customLogin.status).toBe(200);
    const customToken = customLogin.body.token as string;
    expect(customLogin.body.user.modules).toContain('hr');

    // Allowed: HR employee attendance & creation
    const createEmp = await request(app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${customToken}`)
      .send({
        firstName: 'Kiran',
        lastName: 'Joshi',
        phone: '+91-98100-77777',
        department: 'Operations',
        designation: 'Coordinator',
        employeeType: 'non_teaching',
        joiningDate: '2026-11-01',
      });
    expect(createEmp.status).toBe(201);

    // Denied: Fees & Users & Access
    const deniedFees = await request(app)
      .get('/api/v1/fees/invoices')
      .set('Authorization', `Bearer ${customToken}`);
    expect(deniedFees.status).toBe(403);

    const deniedUsers = await request(app)
      .get('/api/v1/organizations/users')
      .set('Authorization', `Bearer ${customToken}`);
    expect(deniedUsers.status).toBe(403);

    // Admin grants Fees module + fees.view to this user
    const grantFees = await request(app)
      .patch(`/api/v1/organizations/users/${customUserId}`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        modules: ['hr', 'fees'],
        permissions: [
          'employees.view',
          'employees.manage',
          'attendance.employees.manage',
          'leaves.approve',
          'payroll.run',
          'fees.view',
        ],
      });
    expect(grantFees.status).toBe(200);

    const allowedFees = await request(app)
      .get('/api/v1/fees/invoices')
      .set('Authorization', `Bearer ${customToken}`);
    expect(allowedFees.status).toBe(200);

    // Admin resets password
    const resetRes = await request(app)
      .post(`/api/v1/organizations/users/${customUserId}/reset-password`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ newPassword: 'NewPass@999' });
    expect(resetRes.status).toBe(200);

    const relogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'priya.custom@springfield.edu', password: 'NewPass@999' });
    expect(relogin.status).toBe(200);
  });

  it('restricts organization and branding management strictly to super_admin', async () => {
    const orgAdminPatch = await request(app)
      .patch('/api/v1/organizations/org-sps')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ crmTitle: 'Unauthorized Rename' });
    expect(orgAdminPatch.status).toBe(403);

    const orgAdminList = await request(app)
      .get('/api/v1/organizations')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(orgAdminList.status).toBe(403);

    const superPatch = await request(app)
      .patch('/api/v1/organizations/org-sps')
      .set('Authorization', `Bearer ${superToken}`)
      .send({ shortName: 'SPS-HQ' });
    expect(superPatch.status).toBe(200);
    expect(superPatch.body.item.shortName).toBe('SPS-HQ');
  });

  it('updates full student details including address, city, state, postalCode, govIdNumber, academicYear and semester', async () => {
    const patchRes = await request(app)
      .patch('/api/v1/students/stu-sps-1')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        address: '108 Lakeview Residency',
        city: 'Noida',
        state: 'UP',
        postalCode: '201301',
        govIdNumber: 'IND-998877',
        academicYear: '2nd Year',
        semester: 'Semester 3',
        admissionDate: '2026-04-01',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.item.address).toBe('108 Lakeview Residency');
    expect(patchRes.body.item.postal_code).toBe('201301');
    expect(patchRes.body.item.gov_id_number).toBe('IND-998877');
    expect(patchRes.body.item.academic_year).toBe('2nd Year');
    expect(patchRes.body.item.semester).toBe('Semester 3');
    expect(patchRes.body.item.admission_date).toBe('2026-04-01');
  });

  it('tracks admission inquiry follow-ups, due reminders, and fee-linked conversion', async () => {
    const createInq = await request(app)
      .post('/api/v1/admissions/inquiries')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        applicantName: 'Riya Sharma',
        guardianName: 'Deepak Sharma',
        phone: '+91-98111-90001',
        source: 'website',
        targetProgramId: 'prg-sps-10',
      });
    expect(createInq.status).toBe(201);
    const inqId = createInq.body.item.id as string;

    const fu = await request(app)
      .post(`/api/v1/admissions/inquiries/${inqId}/followups`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        channel: 'call',
        summary: 'Parent asked for fee breakdown and campus visit',
        nextFollowupAt: '2026-01-01',
      });
    expect(fu.status).toBe(201);

    const dueList = await request(app)
      .get('/api/v1/admissions/inquiries?dueOnly=true')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(dueList.status).toBe(200);
    expect(dueList.body.items.some((i: { id: string; stage: string }) => i.id === inqId && i.stage === 'contacted')).toBe(true);

    const conv = await request(app)
      .post(`/api/v1/admissions/inquiries/${inqId}/convert`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        cohortId: 'coh-sps-10a',
        address: '55 Civil Lines',
        city: 'Delhi',
        feeStructureId: 'fs-sps-10',
      });
    expect(conv.status).toBe(201);
    expect(conv.body.student.address).toBe('55 Civil Lines');
    expect(conv.body.invoice).toBeTruthy();
    expect(conv.body.invoice.total_amount).toBe(18000);

    const summary = await request(app)
      .get('/api/v1/admissions/summary')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(summary.status).toBe(200);
    expect(summary.body.enrolled).toBeGreaterThanOrEqual(2);
  });

  it('separates leads and admissions scopes and promotes leads to applied applications', async () => {
    const leadRes = await request(app)
      .post('/api/v1/admissions/inquiries')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        applicantName: 'Aryan Khanna',
        phone: '+91-98111-88888',
        source: 'referral',
      });
    expect(leadRes.status).toBe(201);
    const leadId = leadRes.body.item.id as string;

    const leadsOnly = await request(app)
      .get('/api/v1/admissions/inquiries?scope=leads')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(leadsOnly.status).toBe(200);
    expect(leadsOnly.body.items.some((i: { id: string }) => i.id === leadId)).toBe(true);

    const promote = await request(app)
      .post(`/api/v1/admissions/inquiries/${leadId}/promote`)
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(promote.status).toBe(200);
    expect(promote.body.item.stage).toBe('applied');

    const admOnly = await request(app)
      .get('/api/v1/admissions/inquiries?scope=admissions')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(admOnly.status).toBe(200);
    expect(admOnly.body.items.some((i: { id: string }) => i.id === leadId)).toBe(true);
  });

  it('supports fee summary, invoice breakdown, discounts/fines, waive and delete', async () => {
    const createInv = await request(app)
      .post('/api/v1/fees/invoices')
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({
        studentId: 'stu-sps-1',
        title: 'Lab & Library Fee',
        dueDate: '2026-12-20',
        totalAmount: 5000,
      });
    expect(createInv.status).toBe(201);
    const invId = createInv.body.item.id;

    const patchInv = await request(app)
      .patch(`/api/v1/fees/invoices/${invId}`)
      .set('Authorization', `Bearer ${spsAdminToken}`)
      .send({ discountAmount: 500, fineAmount: 100, discountReason: 'Merit' });
    expect(patchInv.status).toBe(200);
    expect(patchInv.body.item.discount_amount).toBe(500);
    expect(patchInv.body.item.fine_amount).toBe(100);

    const detail = await request(app)
      .get(`/api/v1/fees/invoices/${invId}`)
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(detail.status).toBe(200);
    expect(detail.body.item.balance_amount).toBe(4600);

    const summary = await request(app)
      .get('/api/v1/fees/summary')
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(summary.status).toBe(200);
    expect(summary.body.totalBilled).toBeGreaterThanOrEqual(4600);

    const del = await request(app)
      .delete(`/api/v1/fees/invoices/${invId}`)
      .set('Authorization', `Bearer ${spsAdminToken}`);
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
  });

  it('requires reason for backdated and advance employee attendance and highlights them', async () => {
    const missingReason = await request(app)
      .post('/api/v1/attendance/employees/bulk')
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({
        date: '2025-01-10',
        records: [{ employeeId: 'emp-sps-1', status: 'present' }],
      });
    expect(missingReason.status).toBe(400);

    const backdated = await request(app)
      .post('/api/v1/attendance/employees/bulk')
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({
        date: '2025-01-10',
        adjustmentReason: 'Biometric sync offline yesterday',
        records: [{ employeeId: 'emp-sps-1', status: 'present' }],
      });
    expect(backdated.status).toBe(201);
    expect(backdated.body.adjustmentType).toBe('backdated');

    const advance = await request(app)
      .post('/api/v1/attendance/employees/bulk')
      .set('Authorization', `Bearer ${spsHrToken}`)
      .send({
        date: '2030-05-01',
        adjustmentReason: 'Pre-approved annual holiday',
        records: [{ employeeId: 'emp-sps-1', status: 'holiday' }],
      });
    expect(advance.status).toBe(201);
    expect(advance.body.adjustmentType).toBe('advance');

    const getBack = await request(app)
      .get('/api/v1/attendance/employees?date=2025-01-10')
      .set('Authorization', `Bearer ${spsHrToken}`);
    expect(getBack.status).toBe(200);
    const row = getBack.body.items.find((i: { employee_id: string }) => i.employee_id === 'emp-sps-1');
    expect(row.adjustment_type).toBe('backdated');
    expect(row.adjustment_reason).toBe('Biometric sync offline yesterday');
  });
});
