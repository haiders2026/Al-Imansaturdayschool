// Exercises the main API flows against a throwaway local data folder.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.LOCAL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "school-"));
const { default: api } = await import("../netlify/functions/api.mjs");
let token = "";
async function call(method, p, body, expect = 200) {
  const res = await api(new Request(`http://x/api${p}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined }));
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (res.status !== expect) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}
const ok = (cond, msg) => { if (!cond) throw new Error("FAILED: " + msg); console.log("✓", msg); };

// Data saved before fees and codes existed, to check the one-time migration.
const { db } = await import("../netlify/functions/lib/store.mjs");
await (await db()).setJSON("settings", { schoolName: "Old", defaultFee: 0 });
await (await db()).setJSON("students", [{ id: "old1", firstName: "Old", lastName: "Student", adminNote: "Status in original sheet: R" }]);
ok((await call("GET", "/setup")).needsSetup, "fresh install needs setup");
token = (await call("POST", "/setup", { name: "Admin", username: "admin", email: "Admin@Example.com", password: "password123" })).token;
await call("POST", "/auth/login", { username: "admin@example.com", password: "password123" });
ok(true, "admin can sign in with their email");
await call("POST", "/auth/recover", { code: "x", username: "admin", password: "whatever12" }, 400);
process.env.ADMIN_RECOVERY_CODE = "correct-horse-battery";
await call("POST", "/auth/recover", { code: "wrong-code-here", username: "admin", password: "whatever12" }, 401);
const rec = await call("POST", "/auth/recover", { code: "correct-horse-battery", username: "admin", password: "recovered12" });
ok(rec.admins.includes("admin"), "recovery code resets the admin password");
await call("GET", "/auth/me", null, 401);
token = rec.token;
await call("POST", "/auth/password", { current: "recovered12", next: "password123" });
token = (await call("POST", "/auth/login", { username: "admin", password: "password123" })).token;
delete process.env.ADMIN_RECOVERY_CODE;
await call("POST", "/setup", { name: "X", username: "x", password: "password123" }, 400);
const old = (await call("GET", "/students")).find((x) => x.id === "old1");
ok(old.code === "R" && old.adminNote === undefined, "old R/C status notes become the private code");
const fees = await call("GET", "/settings");
ok(fees.defaultFee === 150 && fees.bookFee === 25, "fee settings filled in for existing schools");
ok((await call("GET", "/payments/summary")).rows.find((r) => r.studentId === "old1").fee === 175, "fee is $150 + one $25 book by default");
await call("PUT", "/students/old1/books", { books: 2 });
ok((await call("GET", "/payments/summary")).rows.find((r) => r.studentId === "old1").fee === 200, "a second book adds $25");
await call("PUT", "/students/old1/books", { books: 9 }, 400);
await call("DELETE", "/students/old1");
ok(true, "setup can't run twice");

const seedFile = process.argv[2];
if (seedFile) {
  const r = await call("POST", "/seed", JSON.parse(readFileSync(seedFile, "utf8")));
  ok(r.students > 0 && r.teachers.length === 1, `seed loaded ${r.students} students, ${r.attendance} attendance sheets, ${r.payments} payments`);
  const again = await call("POST", "/seed", JSON.parse(readFileSync(seedFile, "utf8")));
  ok(again.payments === 0 && again.teachers.length === 0, "loading the seed twice doesn't duplicate payments or teachers");
  ok((await call("GET", "/students")).length === r.students, "no duplicate students after second load");
} else {
  await call("POST", "/students/import", { rows: [{ firstName: "Ali", lastName: "Khan", className: "Grade 3", fatherPhone: "347-555-0101", paid: "200" }, { firstName: "Sara", lastName: "Khan", className: "Grade 3", fatherPhone: "347-555-0101" }, { firstName: "Omar", lastName: "Ali", className: "Grade 4", motherPhone: "+44 7700 900123" }], importPayments: true });
}
const classes = await call("GET", "/classes");
const students = await call("GET", "/students");
const cls = classes.find((c) => c.studentCount > 1);
const kids = students.filter((s) => s.classId === cls.id).sort((a, b) => !!(b.fatherPhone || b.motherPhone) - !!(a.fatherPhone || a.motherPhone));

const t = await call("POST", "/users", { name: "Teacher T", username: "tt", role: "teacher", password: "teacherpass" });
const asst = await call("POST", "/users", { name: "Assistant A", username: "aa", role: "assistant", password: "assistpass" });
await call("POST", "/classes", { ...cls, teacherIds: [t.user.id], assistantIds: [asst.user.id] });
await call("PUT", `/classes/${cls.id}/whatsapp`, { whatsappLink: "not a link" }, 400);
await call("PUT", `/classes/${cls.id}/whatsapp`, { whatsappLink: "https://chat.whatsapp.com/ABC123" });
await call("PUT", "/settings", { defaultFee: 300 });

const adminToken = token;
token = (await call("POST", "/auth/login", { username: "TT", password: "teacherpass" })).token;
ok((await call("GET", "/classes")).length === 1, "teacher sees only their class");
const tStudents = await call("GET", "/students");
ok(tStudents.length === kids.length && tStudents.every((s) => s.fee === undefined && s.adminNote === undefined && s.code === undefined && s.books === undefined && s.added === undefined), "teacher sees only their students, without fee/admin/code fields");
await call("GET", "/payments/summary", null, 403);
ok(true, "teacher can't see payments");
const other = classes.find((c) => c.id !== cls.id);
if (other) await call("PUT", "/attendance", { classId: other.id, date: "2026-11-01", records: {} }, 403);
await call("PUT", "/attendance", { classId: cls.id, date: "2026-11-07", records: { [kids[0].id]: "A", [kids[1].id]: "P", bogus: "Z" } });
ok(Object.keys((await call("GET", `/attendance?classId=${cls.id}&date=2026-11-07`)).records).length === 2, "attendance saved, invalid statuses dropped");
const test = await call("POST", "/tests", { classId: cls.id, title: "Quran quiz", maxScore: 20, date: "2026-11-07" });
await call("PUT", `/tests/${test.id}/scores`, { scores: { [kids[0].id]: { score: 25 } } }, 400);
await call("PUT", `/tests/${test.id}/scores`, { scores: { [kids[0].id]: { score: 18, comment: "Great" }, [kids[1].id]: { score: 9 } } });
const a = await call("POST", "/assignments", { classId: cls.id, title: "Worksheet", file: { name: "w.pdf", type: "application/pdf", data: Buffer.from("%PDF-1.4 hello").toString("base64") } });
ok(a.file.size === 14, "assignment file uploaded");
const late = await call("POST", "/assignments", { classId: cls.id, title: "Last week's homework", classDate: "2026-09-12", dueDate: "2026-09-19" });
ok(late.classDate === "2026-09-12" && late.createdAt.slice(0, 10) > late.classDate, "a teacher can post an assignment for a past class; the upload date is kept");
await call("POST", "/assignments", { classId: cls.id, title: "Bad", classDate: "next week" }, 400);
const listed = await call("GET", `/assignments?classId=${cls.id}`);
ok(listed.indexOf(listed.find((x) => x.id === late.id)) > listed.indexOf(listed.find((x) => x.id === a.id)), "assignments are listed newest class first");
await call("DELETE", `/assignments/${late.id}`);
const file = await call("GET", `/assignments/${a.id}/file`);
ok(file.startsWith("%PDF"), "assignment file downloads");
{
  // A 10 MB file goes up in 3 MB pieces and comes back down in pieces, byte for byte.
  const PART = 3 * 1024 * 1024;
  const big = Buffer.alloc(10 * 1024 * 1024 + 123, 0);
  for (let i = 0; i < big.length; i += 4096) big[i] = (i / 4096) % 251;
  let uploadId;
  for (let i = 0; i * PART < big.length; i++) ({ uploadId } = await call("POST", "/uploads/part", { uploadId, index: i, data: big.subarray(i * PART, (i + 1) * PART).toString("base64") }));
  await call("POST", "/uploads/part", { uploadId, index: 0, data: Buffer.alloc(PART + 1).toString("base64") }, 400);
  await call("POST", "/uploads/part", { index: 6, data: "AAAA" }, 400);
  const teacherToken = token;
  token = adminToken;
  await call("POST", "/assignments", { classId: cls.id, title: "Someone else's upload", file: { name: "x.pdf", type: "application/pdf", uploadId, parts: 4 } }, 400);
  token = teacherToken;
  const bigA = await call("POST", "/assignments", { classId: cls.id, title: "Big worksheet", file: { name: "big.pdf", type: "application/pdf", uploadId, parts: 4 } });
  ok(bigA.file.size === big.length, "a 10 MB assignment file uploads in pieces");
  const pieces = [];
  for (let i = 0; ; i++) {
    const res = await api(new Request(`http://x/api/assignments/${bigA.id}/file?part=${i}`, { headers: { authorization: `Bearer ${token}` } }));
    pieces.push(Buffer.from(await res.arrayBuffer()));
    if (i + 1 >= Number(res.headers.get("x-file-parts"))) break;
  }
  ok(pieces.length === 4 && pieces.every((x) => x.length <= PART) && Buffer.concat(pieces).equals(big), "a large file downloads in pieces and matches what was uploaded");
  ok((await (await db()).list("upload:")).length === 0, "upload pieces are cleaned up once the file is saved");
  await call("POST", "/assignments", { classId: cls.id, title: "Reused", file: { name: "big.pdf", type: "application/pdf", uploadId, parts: 4 } }, 400);
  let tooBig;
  for (let i = 0; i < 6; i++) ({ uploadId: tooBig } = await call("POST", "/uploads/part", { uploadId: tooBig, index: i, data: Buffer.alloc(PART).toString("base64") }));
  await call("POST", "/assignments", { classId: cls.id, title: "Too big", file: { name: "huge.pdf", type: "application/pdf", uploadId: tooBig, parts: 6 } }, 400);
  await call("DELETE", `/assignments/${bigA.id}`);
}
await call("POST", "/notes", { studentId: kids[0].id, text: "Private note", category: "Behaviour" });
await call("POST", "/notes", { studentId: kids[0].id, text: "Shared praise", category: "Praise", visibleToParent: true });

const plan = await call("POST", "/lessonplans", { classId: cls.id, weekOf: "2026-11-07", title: "Surah Al-Asr", objectives: "Memorise", status: "submitted",
  file: { name: "plan.pdf", type: "application/pdf", data: Buffer.from("%PDF plan").toString("base64") } });
ok(plan.status === "submitted" && plan.authorName === "Teacher T" && plan.file, "teacher submits a lesson plan with a file");
if (other) await call("POST", "/lessonplans", { classId: other.id, title: "Not mine" }, 403);

token = (await call("POST", "/auth/login", { username: "aa", password: "assistpass" })).token;
ok((await call("GET", "/classes")).map((c) => c.id).join() === cls.id, "assistant teacher sees only their grade");
const colleagues = (await call("GET", "/teachers")).map((u) => u.name).sort().join();
ok(colleagues === "Assistant A,Teacher T", "assistant sees only their grade's staff");
ok((await call("GET", "/settings")).defaultFee === undefined, "assistant doesn't see fee settings");
await call("PUT", "/attendance", { classId: cls.id, date: "2026-11-14", records: { [kids[0].id]: "P" } });
ok(true, "assistant teacher can take attendance for their grade");
if (other) await call("PUT", "/attendance", { classId: other.id, date: "2026-11-14", records: {} }, 403);
ok((await call("GET", "/lessonplans")).length === 1, "assistant sees the grade's lesson plans");
await call("GET", "/payments/summary", null, 403);
await call("POST", `/lessonplans/${plan.id}/review`, { status: "approved" }, 403);
ok(true, "assistant can't see payments or approve plans");

token = adminToken;
const reviewed = await call("POST", `/lessonplans/${plan.id}/review`, { status: "changes", feedback: "Add a homework task" });
ok(reviewed.status === "changes" && reviewed.feedback, "admin sends a plan back with feedback");
ok((await call("GET", `/lessonplans/${plan.id}/file`)).startsWith("%PDF"), "lesson plan file downloads");
const { created } = await call("POST", "/users/parents/generate", {});
ok(created.length > 0, `${created.length} parent logins generated`);
const fam = created.find((c) => c.studentIds.includes(kids[0].id));
await call("POST", "/payments", { studentId: kids[0].id, amount: 100, method: "Cash" });
const summary = await call("GET", "/payments/summary");
ok(summary.rows.find((r) => r.studentId === kids[0].id).fee === 325, "default fee plus one book applies");
{
  const owed = (sum, id) => sum.rows.find((r) => r.studentId === id);
  const [a, b] = [kids[0].id, kids[1].id];
  const before = await call("GET", "/payments/summary");
  await call("POST", "/payments/family", { parts: [{ studentId: a, amount: 50 }, { studentId: a, amount: 10 }] }, 400);
  await call("POST", "/payments/family", { parts: [{ studentId: "nobody", amount: 50 }] }, 400);
  const fp = await call("POST", "/payments/family", { date: "2026-11-01", method: "Cash", parts: [{ studentId: a, amount: 60 }, { studentId: b, amount: 40.5 }] });
  ok(fp.payments.length === 2 && fp.total === 100.5 && fp.payments.every((p) => p.receiptNo === fp.receiptNo && p.familyPaymentId === fp.payments[0].familyPaymentId), "a family payment makes one line per child on one receipt");
  const after = await call("GET", "/payments/summary");
  ok(owed(after, a).paid - owed(before, a).paid === 60 && owed(after, b).paid - owed(before, b).paid === 40.5, "each child's balance gets their share");
  const one = await call("POST", "/payments", { studentId: a, amount: 90, method: "Cash" });
  await call("POST", `/payments/${one.id}/split`, { parts: [{ studentId: a, amount: 50 }, { studentId: b, amount: 30 }] }, 400);
  const split = await call("POST", `/payments/${one.id}/split`, { parts: [{ studentId: a, amount: 50 }, { studentId: b, amount: 40 }] });
  const hist = await call("GET", "/payments");
  ok(split.payments.length === 2 && hist.filter((p) => p.receiptNo === one.receiptNo).reduce((t, p) => t + p.amount, 0) === 90 && hist.some((p) => p.id === one.id && p.amount === 50), "a payment on one child can be split between siblings, keeping its receipt and total");
}

// Calendar
await call("POST", "/events", { title: "Eid holiday", type: "noschool", date: "2026-11-21" });
await call("POST", "/events", { title: "Bad dates", date: "2026-11-21", endDate: "2026-11-20" }, 400);
if (other) await call("POST", "/events", { title: "Other grade trip", date: "2026-11-28", classId: other.id });
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
const quiz = await call("POST", "/events", { title: "Grade quiz", type: "exam", date: "2026-11-28", classId: cls.id });
await call("POST", "/events", { title: "School-wide", date: "2026-11-28" }, 403);
if (other) await call("POST", "/events", { title: "Not mine", date: "2026-11-28", classId: other.id }, 403);
ok((await call("GET", "/events")).map((e) => e.title).sort().join() === "Eid holiday,Grade quiz", "teacher adds events for their class and sees only school + own class");
token = adminToken;
ok((await call("GET", "/events")).length === (other ? 3 : 2), "admin sees every calendar entry");

token = (await call("POST", "/auth/login", { username: fam.username, password: fam.tempPassword })).token;
const mine = await call("GET", "/students");
ok(mine.length === fam.studentIds.length && mine.every((s) => s.adminNote === undefined && s.code === undefined), "parent sees only their own children, without private code");
const prof = await call("GET", `/students/${kids[0].id}/profile`);
ok(prof.notes.length === 1 && prof.notes[0].text === "Shared praise", "parent sees only shared notes");
ok(prof.grades[0].percent === 90 && prof.attendance.counts.A >= 1 && prof.finance.paid >= 100, "parent sees grades, attendance and balance");
const stranger = students.find((s) => !fam.studentIds.includes(s.id));
await call("GET", `/students/${stranger.id}/profile`, null, 404);
ok(true, "parent can't open another child");
await call("GET", "/payments", null, 403);
await call("POST", "/notes", { studentId: kids[0].id, text: "x" }, 403);
await call("GET", "/lessonplans", null, 403);
ok(true, "parent can't see payment ledger, lesson plans or write notes");
ok((await call("GET", "/assignments")).some((x) => x.id === a.id), "parent sees class assignments");
ok((await call("GET", "/events")).map((e) => e.title).sort().join() === "Eid holiday,Grade quiz", "parent sees whole-school and their child's class events only");
await call("DELETE", `/events/${quiz.id}`, null, 403);
await call("GET", "/registrations", null, 403);
ok(true, "parent can't delete events or see registrations");

// Online registration (no login)
token = "";
const info = await call("GET", "/register/info");
ok(info.open && info.grades.includes(cls.name) && info.defaultFee === undefined, "registration form lists grades without exposing fee settings");
const family = { fatherName: "Yusuf Rahman", fatherPhone: "(718) 555-0199", address: "1 Main St" };
await call("POST", "/register", { family, children: [{ firstName: "Zaid" }], agree: true }, 400);
await call("POST", "/register", { family: { fatherName: "No phone" }, children: [{ firstName: "Zaid", lastName: "Rahman", grade: cls.name }], agree: true }, 400);
await call("POST", "/register", { family, children: [{ firstName: "Zaid", lastName: "Rahman", grade: cls.name }] }, 400);
const sent = await call("POST", "/register", { family, photoConsent: true, agree: true, children: [
  { firstName: "Zaid", lastName: "Rahman", grade: cls.name, dob: "2017-03-04", allergies: "Peanuts" },
  { firstName: "Huda", lastName: "Rahman", grade: "Not sure", returning: true },
] });
ok(sent.ref.length === 6, "a family registers two children without logging in");
const bot = await call("POST", "/register", { family, agree: true, website: "spam.example", children: [{ firstName: "Bot", lastName: "X", grade: "1" }] });
ok(bot.ok, "spam bots get a quiet OK");
const returning = kids.find((k) => k.fatherPhone || k.motherPhone);
await call("POST", "/register", { agree: true, family: { motherName: "Returning Mum", fatherPhone: returning.fatherPhone || returning.motherPhone }, children: [{ firstName: returning.firstName, lastName: returning.lastName, grade: cls.name, returning: true }] });

token = adminToken;
const regs = await call("GET", "/registrations");
ok(regs.length === 2 && regs.every((r) => r.status === "pending"), "admin sees the registrations (bot entry dropped)");
ok((await call("GET", "/dashboard")).registrationsWaiting === 2, "dashboard counts new registrations");
const newFam = regs.find((r) => r.ref === sent.ref);
await call("POST", `/registrations/${newFam.id}/approve`, { children: [{ classId: "" }, { skip: true }] }, 400);
const approved = await call("POST", `/registrations/${newFam.id}/approve`, { children: [{ classId: cls.id, books: 2 }, { classId: cls.id }], createParentLogin: true });
ok(approved.studentIds.length === 2 && approved.logins.length === 1 && approved.logins[0].username === "7185550199", "approving adds both children and creates one parent login");
const zaid = (await call("GET", "/students")).find((s) => s.id === approved.studentIds[0]);
ok(zaid.classId === cls.id && zaid.books === 2 && zaid.allergies === "Peanuts" && zaid.fatherName === "Yusuf Rahman" && zaid.photoConsent === true, "new student has the family's details, class and books");
ok(zaid.added?.via === "registration" && zaid.added.ref === sent.ref && zaid.added.by && zaid.added.at, "a student added from online registration records the approver and reference");
const manual = await call("POST", "/students", { firstName: "Manual", lastName: "Entry", added: { by: "Someone else" } });
ok(manual.added.via === "manual" && manual.added.by !== "Someone else" && manual.added.byId, "a student added by hand records who added it, and the request can't fake it");
const edited = await call("POST", "/students", { id: manual.id, firstName: "Manual", lastName: "Edited" });
ok(edited.added.at === manual.added.at && edited.added.by === manual.added.by, "editing a student keeps who first added it");
await call("DELETE", `/students/${manual.id}`);
await call("POST", `/registrations/${newFam.id}/approve`, { children: [{ classId: cls.id }] }, 400);
const back = regs.find((r) => r.ref !== sent.ref);
ok(back.children[0].matchId === returning.id, "a returning child is matched to their existing record");
const before = (await call("GET", "/students")).length;
await call("POST", `/registrations/${back.id}/approve`, { children: [{ classId: cls.id }] });
ok((await call("GET", "/students")).length === before, "approving a returning child updates them instead of duplicating");
{
  const fams = await call("GET", "/registrations/families");
  const fam = fams.find((f) => f.children.some((c) => c.id === zaid.id));
  ok(fam && fam.children.length === 2 && fam.login === "7185550199", "enrolled families list shows each family's children and login");
  await call("POST", "/registrations/families/sibling", { siblingOf: zaid.id, firstName: "Huda", classId: "" }, 400);
  await call("POST", "/registrations/families/sibling", { siblingOf: zaid.id, firstName: zaid.firstName, classId: cls.id }, 400);
  const sib = await call("POST", "/registrations/families/sibling", { siblingOf: zaid.id, firstName: "Ibrahim", gender: "Male", classId: cls.id, books: 2 });
  ok(sib.student.lastName === zaid.lastName && sib.student.fatherPhone === zaid.fatherPhone && sib.student.books === 2 && sib.student.added.via === "sibling", "a sibling gets the family's details and records who added them");
  ok(sib.logins.includes("7185550199") && (await call("GET", "/users")).find((u) => u.username === "7185550199").studentIds.includes(sib.student.id), "the new sibling is linked to the family's parent login");
  await call("DELETE", `/students/${sib.student.id}`);
}
await call("PUT", "/settings", { registrationOpen: false });
token = "";
ok((await call("GET", "/register/info")).open === false, "admin can close registration");
await call("POST", "/register", { family, agree: true, children: [{ firstName: "Late", lastName: "R", grade: cls.name }] }, 400);
token = adminToken;
await call("PUT", "/settings", { registrationOpen: true });

// Documents
token = adminToken;
const pdf = (text) => ({ name: "doc.pdf", type: "application/pdf", data: Buffer.from(`%PDF ${text}`).toString("base64") });
const docAll = await call("POST", "/documents", { title: "Handbook", category: "Policies", audience: "all", file: pdf("handbook") });
const docStaff = await call("POST", "/documents", { title: "Staff rota", audience: "staff", file: pdf("rota") });
await call("POST", "/documents", { title: "Board minutes", audience: "admin", file: pdf("minutes") });
await call("POST", "/documents", { title: "No file", audience: "all" }, 400);
if (other) await call("POST", "/documents", { title: "Other grade trip form", audience: "class", classId: other.id, file: pdf("trip") });
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
const myDoc = await call("POST", "/documents", { title: "Grade reading list", audience: "class", classId: cls.id, file: pdf("reading") });
await call("POST", "/documents", { title: "Whole school", audience: "all", file: pdf("x") }, 403);
ok((await call("GET", "/documents")).map((d) => d.title).sort().join() === "Grade reading list,Handbook,Staff rota", "teacher sees school, staff and own-grade documents only");
await call("DELETE", `/documents/${docAll.id}`, null, 403);
token = (await call("POST", "/auth/login", { username: fam.username, password: fam.tempPassword })).token;
ok((await call("GET", "/documents")).map((d) => d.title).sort().join() === "Grade reading list,Handbook", "parent sees everyone and own-grade documents only");
ok((await call("GET", `/documents/${myDoc.id}/file`)).startsWith("%PDF reading"), "parent opens their grade's PDF");
await call("GET", `/documents/${docStaff.id}/file`, null, 404);
await call("POST", "/documents", { title: "x", audience: "class", classId: cls.id, file: pdf("x") }, 403);
ok(true, "parent can't open staff documents or upload");

// Messages and private notes
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
const tMsg = await call("POST", "/messages", { type: "homework", body: "As-salamu alaykum {parent}, {child} has homework.", studentIds: kids.map((k) => k.id) });
ok(tMsg.type === "homework" && tMsg.authorRole === "teacher", "teacher writes a message to their class's parents");
if (other) await call("POST", "/messages", { body: "hi", studentIds: [students.find((x) => x.classId === other.id).id] }, 403);
await call("POST", "/messages", { body: "", studentIds: [kids[0].id] }, 400);
await call("POST", "/messages/logins", { studentIds: [kids[0].id] }, 403);
const note = await call("POST", "/mynotes", { title: "Lesson idea", text: "Use flashcards", pinned: true });
ok((await call("GET", "/mynotes")).length === 1, "teacher keeps private notes");
token = (await call("POST", "/auth/login", { username: "aa", password: "assistpass" })).token;
ok((await call("GET", "/mynotes")).length === 0, "another teacher can't see them");
await call("DELETE", `/mynotes/${note.id}`, null, 404);
ok((await call("GET", "/messages")).length === 0, "assistant only sees messages they sent or were sent");
token = adminToken;
ok((await call("GET", "/mynotes")).length === 0, "not even the admin sees a teacher's notes");
const bMsg = await call("POST", "/messages", { type: "announcement", subject: "Eid party", body: "Join us", studentIds: students.map((x) => x.id), userIds: [t.user.id] });
await call("POST", "/messages", { body: "WhatsApp only", inApp: false, studentIds: [kids[0].id] });
const logins = await call("POST", "/messages/logins", { studentIds: [kids[0].id] });
ok(logins.logins.length === 1 && logins.logins[0].tempPassword === "", "login details for a family that has a login keep their password");
const reset = await call("POST", "/messages/logins", { studentIds: [kids[0].id], reset: true });
ok(reset.logins[0].tempPassword.length > 5, "login details can include a new password");
fam.tempPassword = reset.logins[0].tempPassword;
token = (await call("POST", "/auth/login", { username: fam.username, password: fam.tempPassword })).token;
const inbox = await call("GET", "/messages");
ok(inbox.map((m) => m.id).sort().join() === [tMsg.id, bMsg.id].sort().join() && inbox.every((m) => m.userIds === undefined && m.studentIds.every((id) => fam.studentIds.includes(id))), "parent sees the teacher's and office's messages (not WhatsApp-only ones, and no other families)");
await call("POST", "/messages", { body: "x", studentIds: [kids[0].id] }, 403);
await call("GET", "/mynotes", null, 403);
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
ok((await call("GET", "/messages")).some((m) => m.id === bMsg.id), "staff see messages the office sent to them");
token = adminToken;

// Dashboard picture
token = adminToken;
const jpg = { name: "eid.jpg", type: "image/jpeg", data: Buffer.from("\xff\xd8\xff fake jpeg", "latin1").toString("base64") };
await call("PUT", "/dashboard/image", { file: { ...jpg, type: "application/pdf" } }, 400);
const pic = await call("PUT", "/dashboard/image", { file: jpg, caption: "Eid Mubarak" });
ok(pic.caption === "Eid Mubarak" && (await call("GET", "/dashboard")).image.updatedAt === pic.updatedAt, "admin uploads the dashboard picture");
token = (await call("POST", "/auth/login", { username: fam.username, password: fam.tempPassword })).token;
ok((await call("GET", "/dashboard")).image.caption === "Eid Mubarak" && (await call("GET", "/dashboard/image")).length > 0, "parents see the dashboard picture");
await call("PUT", "/dashboard/image", { file: jpg }, 403);
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
await call("DELETE", "/dashboard/image", null, 403);
ok(true, "only admins can change the picture");
token = adminToken;

// Per-person module access
token = adminToken;
await call("POST", "/users", { id: t.user.id, name: "Teacher T", username: "tt", role: "teacher", modules: ["attendance", "students"] });
token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
ok((await call("GET", "/auth/me")).user.access.join() === "attendance,students", "teacher's access shows only the ticked modules");
await call("GET", `/attendance?classId=${cls.id}&date=2026-11-07`);
await call("GET", "/tests", null, 403);
await call("GET", "/documents", null, 403);
await call("POST", "/notes", { studentId: kids[0].id, text: "x" }, 403);
ok(true, "teacher can use attendance but not grades, documents or notes once those are switched off");
token = adminToken;
await call("POST", "/users", { id: t.user.id, name: "Teacher T", username: "tt", role: "teacher", modules: ["attendance", "grades", "assignments", "lessonplans", "students", "notes", "reports", "calendar", "documents", "classes", "messages", "mynotes", "payments"] });
ok((await call("GET", "/users")).find((u) => u.id === t.user.id).modules === null, "ticking everything gives a teacher the normal access back (office modules ignored)");
const office = await call("POST", "/users", { name: "Office", username: "office", role: "admin", password: "officepass1", modules: ["payments"] });
token = (await call("POST", "/auth/login", { username: "office", password: "officepass1" })).token;
await call("GET", "/payments/summary");
await call("GET", "/registrations", null, 403);
await call("GET", "/users", null, 403);
await call("POST", "/users", { id: office.user.id, name: "Office", username: "office", role: "admin", modules: null }, 403);
await call("PUT", "/settings", { defaultFee: 1 }, 403);
await call("GET", "/backup", null, 403);
const officeDash = await call("GET", "/dashboard");
ok(officeDash.finance && officeDash.registrationsWaiting === undefined, "office login with only Payments can take payments but not registrations, staff, settings or backups");
token = adminToken;
const me = await call("GET", "/auth/me");
await call("POST", "/users", { id: me.user.id, name: me.user.name, username: me.user.username, role: "teacher", active: false, modules: [] });
ok((await call("GET", "/auth/me")).user.access.includes("users"), "an admin can't lock themselves out");

// Extra classes: a student from another class also joins the teacher's class (e.g. a Quran group).
{
  token = adminToken;
  const extraCls = await call("POST", "/classes", { name: "Quran Hifz" });
  const outsider = students.find((s) => s.classId !== cls.id && s.active !== false);
  const saved = await call("POST", "/students", { ...outsider, extraClassIds: [extraCls.id, outsider.classId, "nope"] });
  ok(saved.extraClassIds.length === 1 && saved.extraClassIds[0] === extraCls.id && saved.classId === outsider.classId, "a student can be added to an extra class (main class and unknown classes ignored)");
  ok((await call("GET", "/classes")).find((c) => c.id === extraCls.id).studentCount === 1, "the extra class counts the student");
  await call("POST", "/classes", { ...extraCls, teacherIds: [t.user.id] });
  token = (await call("POST", "/auth/login", { username: "tt", password: "teacherpass" })).token;
  ok((await call("GET", "/students")).some((s) => s.id === outsider.id), "the extra class's teacher sees the student");
  await call("PUT", "/attendance", { classId: extraCls.id, date: "2026-11-14", records: { [outsider.id]: "P" } });
  const quiz = await call("POST", "/tests", { classId: extraCls.id, title: "Hifz check", maxScore: 10, date: "2026-11-14" });
  await call("PUT", `/tests/${quiz.id}/scores`, { scores: { [outsider.id]: { score: 9 } } });
  token = adminToken;
  ok((await call("GET", `/students/${outsider.id}/profile`)).grades.some((g) => g.test.id === quiz.id), "grades from the extra class show on the student's profile");
  await call("DELETE", `/classes/${extraCls.id}`);
  ok(!(await call("GET", "/students")).find((s) => s.id === outsider.id).extraClassIds.length, "deleting an extra class just removes it from the student");
}

token = adminToken;
const backup = await call("GET", "/backup");
ok(backup.students.length === students.length + 2 && backup.attendance.length > 0 && backup.events.length && backup.registrations.length === 2 && backup.documents.length >= 4, "backup includes data, calendar and registrations");
await call("POST", "/auth/password", { current: "password123", next: "newpassword1" });
await call("GET", "/auth/me", null, 401);
ok(true, "old token stops working after password change");
token = "garbage";
await call("GET", "/students", null, 401);
console.log("\nAll checks passed.");
