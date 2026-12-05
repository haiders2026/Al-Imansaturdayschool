import { state, api, esc, fmtDate, fmtMoney, today, studentName, className, studentById, classOptions, toast, emptyState, modal, onSubmit, confirmBox, download, toCSV, waChat, parentPhone, parentName, familyKey } from "../core.js";
import { exportBar, wireExport, tableRows } from "../export.js";

let exp; // export toolbar settings for the tab on screen
const METHODS = ["Cash", "Card", "Bank transfer", "Zelle", "Cheque", "Online", "Other"];

export async function render(page, [view = "families"]) {
  const [summary, payments] = await Promise.all([api("GET", "/payments/summary"), api("GET", "/payments")]);
  const t = summary.totals;
  const collectedThisMonth = payments.filter((p) => p.date?.slice(0, 7) === today().slice(0, 7)).reduce((s, p) => s + Number(p.amount), 0);

  page.innerHTML = `
    <div class="page-head"><div><h1>Payments</h1><div class="muted">Yearly fee = ${fmtMoney(state.settings.defaultFee)} + ${fmtMoney(state.settings.bookFee)} per book. Change books per student under “By student”, and the amounts in Settings.</div></div>
      <div class="btn-row">${exportBar()}<button class="btn" id="pay">+ Record payment</button></div></div>
    <div class="stats">
      <div class="stat"><div class="label">Expected</div><div class="value">${fmtMoney(t.fee)}</div></div>
      <div class="stat"><div class="label">Collected</div><div class="value">${fmtMoney(t.paid)}</div><div class="sub">${t.fee ? Math.round((t.paid / t.fee) * 100) : 0}% of expected</div></div>
      <div class="stat"><div class="label">Outstanding</div><div class="value" style="color:var(--red)">${fmtMoney(t.balance)}</div><div class="sub">${summary.rows.filter((r) => r.balance > 0).length} students</div></div>
      <div class="stat"><div class="label">This month</div><div class="value">${fmtMoney(collectedThisMonth)}</div></div>
    </div>
    <div class="tabs"><button data-view="families">By family</button><button data-view="balances">By student</button><button data-view="history">Payment history</button><button data-view="report">Parents who paid (report)</button></div>
    <div class="card" id="body"></div>`;

  page.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === view);
    b.onclick = () => { location.hash = `#/payments/${b.dataset.view}`; };
  });
  page.querySelector("#pay").onclick = () => paymentForm();
  const titles = { families: "Fees by family", balances: "Fees by student", history: "Payment history", report: "Parents who paid" };
  exp = wireExport(page, { title: titles[view] || "Payments", rows: () => tableRows(page.querySelector("#body table")) });
  const body = page.querySelector("#body");
  if (view === "history") drawHistory(body, payments, page);
  else if (view === "report") drawPaidReport(body, payments, page);
  else if (view === "families") drawFamilies(body, summary.rows, page);
  else drawBalances(body, summary.rows, page);
}

function drawBalances(body, rows, page) {
  let filter = "owing", cls = "", q = "";
  body.innerHTML = `<div class="toolbar">
    <div class="field" style="flex:1"><label>Search</label><input id="q" placeholder="Student or parent"></div>
    <div class="field"><label>Class</label><select id="cls">${classOptions("", { includeAll: true })}</select></div>
    <div class="field"><label>Show</label><select id="f"><option value="owing">Owing money</option><option value="paid">Paid in full</option><option value="all">Everyone</option></select></div></div>
    <div id="t"></div>`;
  const list = () => rows.map((r) => ({ ...r, s: studentById(r.studentId) })).filter((r) => r.s)
    .filter((r) => filter === "all" || (filter === "owing" ? r.balance > 0 : r.balance <= 0))
    .filter((r) => !cls || r.s.classId === cls)
    .filter((r) => !q || [studentName(r.s), r.s.fatherName, r.s.motherName].join(" ").toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.balance - a.balance);
  const draw = () => {
    const l = list();
    body.querySelector("#t").innerHTML = l.length ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Class</th><th>Books</th><th class="num">Fee</th><th class="num">Paid</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${l.map((r) => {
        const msg = `As-salamu alaykum ${parentName(r.s)}, this is a gentle reminder from ${state.settings.schoolName} that ${fmtMoney(r.balance)} is still due for ${r.s.firstName}'s ${state.settings.academicYear || ""} fees. JazakAllahu khayran.`;
        return `<tr><td><a href="#/student/${r.s.id}/payments">${esc(studentName(r.s))}</a></td><td>${esc(className(r.s.classId))}</td>
          <td><select data-books="${r.s.id}" aria-label="Books for ${esc(studentName(r.s))}" style="width:auto;padding:4px 8px">${[0, 1, 2, 3].map((n) => `<option ${n === r.books ? "selected" : ""}>${n}</option>`).join("")}</select></td>
          <td class="num">${fmtMoney(r.fee)}</td><td class="num">${fmtMoney(r.paid)}</td>
          <td class="num">${r.balance > 0 ? `<span class="badge red">${fmtMoney(r.balance)}</span>` : `<span class="badge green">Paid</span>`}</td>
          <td><div class="btn-row"><button class="btn sm" data-pay="${r.s.id}">Record</button>${r.balance > 0 && parentPhone(r.s) ? `<a class="btn sm wa" href="${waChat(parentPhone(r.s), msg)}" target="_blank" rel="noopener">Remind</a>` : ""}</div></td></tr>`;
      }).join("")}</tbody></table></div>` : emptyState("Nobody in this list.");
    body.querySelectorAll("[data-pay]").forEach((b) => b.onclick = () => paymentForm(b.dataset.pay));
    body.querySelectorAll("[data-books]").forEach((sel) => sel.onchange = async () => {
      try {
        const n = Number(sel.value);
        await api("PUT", `/students/${sel.dataset.books}/books`, { books: n });
        const r = rows.find((x) => x.studentId === sel.dataset.books);
        const change = (n - r.books) * (Number(state.settings.bookFee) || 0);
        Object.assign(r, { books: n, fee: r.fee + change, balance: r.balance + change });
        studentById(r.studentId).books = n;
        toast(`Books updated — fee is now ${fmtMoney(r.fee)}`);
        draw();
      } catch (err) { toast(err.message, "error"); }
    });
  };
  draw();
  body.querySelector("#q").oninput = (e) => { q = e.target.value; draw(); };
  body.querySelector("#cls").onchange = (e) => { cls = e.target.value; draw(); };
  body.querySelector("#f").onchange = (e) => { filter = e.target.value; draw(); };
  exp.filename = "fee-balances";
  exp.rows = () => [
    ["Student", "Class", "Parent", "Phone", "Fee", "Paid", "Balance"],
    ...rows.map((r) => ({ ...r, s: studentById(r.studentId) })).filter((r) => r.s).map((r) => [studentName(r.s), className(r.s.classId), parentName(r.s), parentPhone(r.s), r.fee, r.paid, r.balance]),
  ];
}

// Families often pay for all their children at once, so balances are clearest per family.
function drawFamilies(body, rows, page) {
  const fams = new Map();
  rows.forEach((r) => {
    const s = studentById(r.studentId);
    if (!s) return;
    const k = familyKey(s);
    if (!fams.has(k)) fams.set(k, { name: parentName(s) + (s.lastName ? ` (${s.lastName})` : ""), phone: parentPhone(s), kids: [], fee: 0, paid: 0 });
    const f = fams.get(k);
    f.kids.push(s); f.fee += r.fee; f.paid += r.paid;
  });
  const list = [...fams.values()].map((f) => ({ ...f, balance: f.fee - f.paid }));
  let filter = "owing", q = "";
  body.innerHTML = `<div class="toolbar"><div class="field" style="flex:1"><label>Search</label><input id="q" placeholder="Family or child"></div>
    <div class="field"><label>Show</label><select id="f"><option value="owing">Owing money</option><option value="paid">Paid in full</option><option value="all">Everyone</option></select></div></div><div id="t"></div>`;
  const draw = () => {
    const l = list.filter((f) => filter === "all" || (filter === "owing" ? f.balance > 0 : f.balance <= 0))
      .filter((f) => !q || (f.name + " " + f.kids.map(studentName).join(" ")).toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => b.balance - a.balance);
    body.querySelector("#t").innerHTML = l.length ? `<div class="table-wrap"><table><thead><tr><th>Family</th><th>Children</th><th class="num">Fees</th><th class="num">Paid</th><th class="num">Balance</th><th></th></tr></thead><tbody>
      ${l.map((f) => {
        const msg = `As-salamu alaykum ${f.name.replace(/ \(.*\)$/, "")}, this is a gentle reminder from ${state.settings.schoolName} that ${fmtMoney(f.balance)} is still due for ${f.kids.map((k) => k.firstName).join(" & ")}'s ${state.settings.academicYear || ""} fees. JazakAllahu khayran.`;
        return `<tr><td><strong>${esc(f.name)}</strong><div class="muted small">${esc(f.phone)}</div></td>
          <td class="small">${f.kids.map((k) => `<a href="#/student/${k.id}/payments">${esc(k.firstName)}</a> <span class="muted">${esc(className(k.classId))}</span>`).join("<br>")}</td>
          <td class="num">${fmtMoney(f.fee)}</td><td class="num">${fmtMoney(f.paid)}</td>
          <td class="num">${f.balance > 0 ? `<span class="badge red">${fmtMoney(f.balance)}</span>` : f.fee || f.paid ? `<span class="badge green">${f.balance < 0 ? "Credit " + fmtMoney(-f.balance) : "Paid"}</span>` : ""}</td>
          <td><div class="btn-row"><button class="btn sm" data-fampay="${f.kids[0].id}">Record</button>${f.balance > 0 && f.phone ? `<a class="btn sm wa" href="${waChat(f.phone, msg)}" target="_blank" rel="noopener">Remind</a>` : ""}</div></td></tr>`;
      }).join("")}</tbody></table></div>
      <p class="muted small">Siblings are grouped by parent phone number. <strong>Record</strong> takes one payment from the family and splits it between the children. A payment already recorded on one child can be split from Payment history.</p>` : emptyState("Nobody in this list.");
    body.querySelectorAll("[data-fampay]").forEach((b) => b.onclick = () => familyPaymentForm(b.dataset.fampay));
  };
  draw();
  body.querySelector("#q").oninput = (e) => { q = e.target.value; draw(); };
  body.querySelector("#f").onchange = (e) => { filter = e.target.value; draw(); };
  exp.filename = "family-balances";
  exp.rows = () => [
    ["Family", "Phone", "Children", "Fees", "Paid", "Balance"], ...list.map((f) => [f.name, f.phone, f.kids.map(studentName).join("; "), f.fee, f.paid, f.balance]),
  ];
}

// Printable list of every family that has paid: parents, children, each payment and the total.
function drawPaidReport(body, payments, page) {
  let from = "", to = "";
  body.innerHTML = `<div class="toolbar no-print">
      <div class="field"><label>From</label><input type="date" id="from"></div>
      <div class="field"><label>To</label><input type="date" id="to"></div>
</div>
    <div class="print-only"><h2>${esc(state.settings.schoolName)} — Payments received by parent</h2></div>
    <div id="t"></div>`;
  const families = () => {
    const fams = new Map();
    payments.filter((p) => (!from || p.date >= from) && (!to || p.date <= to)).forEach((p) => {
      const s = studentById(p.studentId);
      if (!s) return;
      const k = familyKey(s);
      if (!fams.has(k)) {
        const siblings = state.students.filter((x) => familyKey(x) === k && x.active !== false);
        fams.set(k, { father: s.fatherName, mother: s.motherName, guardian: s.guardianName, phone: parentPhone(s), kids: siblings.length ? siblings : [s], payments: [], total: 0 });
      }
      const f = fams.get(k);
      f.payments.push(p);
      f.total += Number(p.amount || 0);
    });
    return [...fams.values()].sort((a, b) => (a.father || a.mother || "").localeCompare(b.father || b.mother || ""));
  };
  const parents = (f) => [f.father && `${f.father} (father)`, f.mother && `${f.mother} (mother)`, f.guardian && `${f.guardian} (guardian)`].filter(Boolean);
  const draw = () => {
    const l = families();
    const total = l.reduce((sum, f) => sum + f.total, 0);
    body.querySelector("#t").innerHTML = l.length ? `<p><strong>${l.length}</strong> families paid a total of <strong>${fmtMoney(total)}</strong>${from || to ? ` between ${from ? fmtDate(from) : "the start"} and ${to ? fmtDate(to) : "today"}` : ""}.</p>
      <div class="table-wrap"><table><thead><tr><th>#</th><th>Parents</th><th>Phone</th><th>Children</th><th>Payments</th><th class="num">Total paid</th></tr></thead><tbody>
      ${l.map((f, i) => `<tr style="vertical-align:top"><td>${i + 1}</td><td>${parents(f).map(esc).join("<br>") || "—"}</td><td>${esc(f.phone)}</td>
        <td>${f.kids.map((k) => `${esc(studentName(k))} <span class="muted small">${esc(className(k.classId))}</span>`).join("<br>")}</td>
        <td class="small">${f.payments.sort((a, b) => a.date.localeCompare(b.date)).map((p) => `${fmtDate(p.date)} · ${fmtMoney(p.amount)}${p.method ? ` · ${esc(p.method)}` : ""}`).join("<br>")}</td>
        <td class="num"><strong>${fmtMoney(f.total)}</strong></td></tr>`).join("")}
      <tr><td colspan="5"><strong>Total</strong></td><td class="num"><strong>${fmtMoney(total)}</strong></td></tr></tbody></table></div>` : emptyState("No payments in this period.");
  };
  draw();
  body.querySelector("#from").onchange = (e) => { from = e.target.value; draw(); };
  body.querySelector("#to").onchange = (e) => { to = e.target.value; draw(); };
  exp.filename = "payments-by-parent";
  exp.rows = () => [
    ["Father", "Mother", "Guardian", "Phone", "Children", "Classes", "Number of payments", "Payment dates and amounts", "Total paid"],
    ...families().map((f) => [f.father, f.mother, f.guardian, f.phone, f.kids.map(studentName).join("; "), f.kids.map((k) => className(k.classId)).join("; "), f.payments.length,
      f.payments.map((p) => `${p.date} ${p.amount}`).join("; "), f.total]),
  ];
}

function drawHistory(body, payments, page) {
  body.innerHTML = payments.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Receipt</th><th>Student</th><th class="num">Amount</th><th>Method</th><th>Reference / note</th><th>By</th><th></th></tr></thead><tbody>
    ${payments.map((p) => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.receiptNo || "")}</td><td>${esc(studentName(studentById(p.studentId)))}</td><td class="num">${fmtMoney(p.amount)}</td>
      <td>${esc(p.method || "")}</td><td>${esc([p.reference, p.note].filter(Boolean).join(" · "))}</td><td>${esc(p.recordedBy || "")}</td>
      <td><div class="btn-row"><button class="btn link small" data-receipt="${p.id}">Receipt</button><button class="btn link small" data-edit="${p.id}">Edit</button>${siblingsOf(studentById(p.studentId)).length > 1 ? `<button class="btn link small" data-split="${p.id}">Split</button>` : ""}<button class="btn link small" style="color:var(--red)" data-del="${p.id}">Delete</button></div></td></tr>`).join("")}
  </tbody></table></div>` : emptyState("No payments recorded yet.");
  body.querySelectorAll("[data-receipt]").forEach((b) => b.onclick = () => { const p = payments.find((x) => x.id === b.dataset.receipt); showReceipt(p, studentById(p.studentId), false, p.familyPaymentId ? payments.filter((x) => x.familyPaymentId === p.familyPaymentId) : null); });
  body.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { const p = payments.find((x) => x.id === b.dataset.edit); paymentForm(p.studentId, p); });
  body.querySelectorAll("[data-split]").forEach((b) => b.onclick = () => familyPaymentForm(null, payments.find((x) => x.id === b.dataset.split)));
  body.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!(await confirmBox("Delete this payment record?"))) return;
    await api("DELETE", `/payments/${b.dataset.del}`);
    toast("Payment deleted");
    window.refreshPage();
  });
  exp.filename = "payments";
  exp.rows = () => [
    ["Date", "Receipt", "Student", "Class", "Amount", "Method", "Reference", "Note", "Recorded by"],
    ...payments.map((p) => { const s = studentById(p.studentId); return [p.date, p.receiptNo, studentName(s), className(s?.classId), p.amount, p.method, p.reference, p.note, p.recordedBy]; }),
  ];
}

export function paymentForm(studentId = "", p = {}) {
  const students = state.students.filter((s) => s.active !== false || s.id === studentId).sort((a, b) => studentName(a).localeCompare(studentName(b)));
  const { el, close } = modal({
    title: p.id ? "Edit payment" : "Record payment",
    body: `<form>
      <div class="field"><label>Student</label><select name="studentId" required><option value="">Choose…</option>${students.map((s) => `<option value="${s.id}" ${s.id === studentId ? "selected" : ""}>${esc(studentName(s))} — ${esc(className(s.classId))}</option>`).join("")}</select></div>
      <div class="form-grid">
        <div class="field"><label>Amount (${esc(state.settings.currency || "$")})</label><input type="number" step="0.01" name="amount" value="${p.amount ?? ""}" required></div>
        <div class="field"><label>Date</label><input type="date" name="date" value="${p.date || today()}" required></div>
        <div class="field"><label>Method</label><select name="method">${METHODS.map((m) => `<option ${m === p.method ? "selected" : ""}>${m}</option>`).join("")}</select></div>
        <div class="field"><label>Reference / cheque #</label><input name="reference" value="${esc(p.reference || "")}"></div>
      </div>
      <div class="field"><label>Note</label><input name="note" value="${esc(p.note || "")}" placeholder="e.g. Term 1, sibling discount…"></div>
      ${p.id ? "" : `<p class="small" id="fam-hint" hidden>Paying for brothers or sisters too? <a href="#" id="fam-link">Split one payment between the children</a></p>`}
      <div class="modal-foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" type="submit">Save</button></div></form>`,
  });
  const pick = el.querySelector("[name=studentId]");
  const hint = () => { const h = el.querySelector("#fam-hint"); if (h) h.hidden = siblingsOf(studentById(pick.value)).length < 2; };
  pick.onchange = hint;
  hint();
  el.querySelector("#fam-link")?.addEventListener("click", (e) => { e.preventDefault(); close(); familyPaymentForm(pick.value); });
  onSubmit(el.querySelector("form"), async (v) => {
    const saved = await api("POST", "/payments", { ...v, id: p.id });
    toast("Payment saved");
    close();
    if (!p.id) showReceipt(saved, studentById(saved.studentId), true);
    else window.refreshPage();
  });
}

export function showReceipt(p, s, refreshOnClose = false, parts = null) {
  const lines = (parts || [p]).map((x) => ({ s: studentById(x.studentId) || s, amount: Number(x.amount) }));
  const total = lines.reduce((t, x) => t + x.amount, 0);
  const forWhom = lines.length > 1 ? `${lines.map((x) => `${x.s?.firstName} ${fmtMoney(x.amount)}`).join(", ")}` : `${s?.firstName}'s fees`;
  const msg = `As-salamu alaykum ${parentName(s)}, we received ${fmtMoney(total)} for ${forWhom} on ${fmtDate(p.date)} (receipt ${p.receiptNo || ""}). JazakAllahu khayran — ${state.settings.schoolName}`;
  const { el, close } = modal({
    title: "Receipt",
    body: `<div style="border:1px dashed #9bb;padding:20px;border-radius:10px">
      <div style="text-align:center"><img src="/logo.png" width="80" alt="Al-Iman logo"><h2 style="margin:6px 0 0">${esc(state.settings.schoolName)}</h2><div class="muted">Payment receipt</div></div>
      <dl class="kv" style="margin-top:16px"><dt>Receipt #</dt><dd>${esc(p.receiptNo || "")}</dd><dt>Date</dt><dd>${fmtDate(p.date)}</dd>
      <dt>${lines.length > 1 ? "Students" : "Student"}</dt><dd>${lines.map((x) => `${esc(studentName(x.s))} (${esc(className(x.s?.classId))})${lines.length > 1 ? ` · ${fmtMoney(x.amount)}` : ""}`).join("<br>")}</dd><dt>Received from</dt><dd>${esc(parentName(s))}</dd>
      <dt>${lines.length > 1 ? "Total" : "Amount"}</dt><dd><strong style="font-size:1.2rem">${fmtMoney(total)}</strong></dd><dt>Method</dt><dd>${esc(p.method || "")}${p.reference ? ` · ${esc(p.reference)}` : ""}</dd>
      ${p.note ? `<dt>Note</dt><dd>${esc(p.note)}</dd>` : ""}<dt>Received by</dt><dd>${esc(p.recordedBy || "")}</dd></dl>
      <p class="muted small" style="text-align:center;margin-top:16px">JazakAllahu khayran for supporting our school.</p></div>
      <div class="modal-foot no-print">${parentPhone(s) ? `<a class="btn wa" href="${waChat(parentPhone(s), msg)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ""}<button class="btn secondary" id="print">Print</button><button class="btn" data-close>Done</button></div>`,
  });
  el.querySelector("#print").onclick = () => { document.body.classList.add("printing-modal"); print(); document.body.classList.remove("printing-modal"); };
  if (refreshOnClose) el.parentElement.addEventListener("click", (e) => { if (e.target === el.parentElement || e.target.closest("[data-close]")) window.refreshPage(); });
  return close;
}

const siblingsOf = (s) => (s ? state.students.filter((x) => (x.active !== false || x.id === s.id) && familyKey(x) === familyKey(s)) : [])
  .sort((a, b) => a.firstName.localeCompare(b.firstName));

// Fill each child up to what they still owe, in order; anything left over goes on the first child.
function shareOut(total, kids) {
  let left = Math.round(total * 100);
  const out = kids.map((k) => { const n = Math.min(left, Math.max(Math.round(k.owes * 100), 0)); left -= n; return n; });
  if (out.length) out[0] += left;
  return out.map((n) => n / 100);
}

// Record one payment from a family and split it between the children, or (with `orig`) re-split
// a payment that was recorded on one child. Each child gets their own line so their balance is right.
export async function familyPaymentForm(studentId, orig = null) {
  const first = studentById(orig ? orig.studentId : studentId);
  const { rows } = await api("GET", "/payments/summary");
  const kids = siblingsOf(first).map((k) => {
    const r = rows.find((x) => x.studentId === k.id) || { fee: 0, paid: 0, balance: 0 };
    // When re-splitting, act as if the original payment hadn't been recorded yet.
    const owes = r.balance + (orig && orig.studentId === k.id ? Number(orig.amount) : 0);
    return { ...k, fee: r.fee, owes };
  });
  const familyOwes = kids.reduce((t, k) => t + Math.max(k.owes, 0), 0);
  const { el, close } = modal({
    title: orig ? `Split payment ${orig.receiptNo || ""} between the children` : `Family payment — ${parentName(first)}`,
    wide: true,
    body: `<form>
      ${orig ? `<p>This ${fmtMoney(orig.amount)} payment from ${fmtDate(orig.date)} is recorded on ${esc(first.firstName)}. Choose how much belongs to each child. The total stays ${fmtMoney(orig.amount)}.</p>`
        : `<div class="form-grid">
        <div class="field"><label>Total paid (${esc(state.settings.currency || "$")})</label><input type="number" step="0.01" min="0" name="total" required placeholder="${familyOwes ? familyOwes.toFixed(2) : ""}"></div>
        <div class="field"><label>Date</label><input type="date" name="date" value="${today()}" required></div>
        <div class="field"><label>Method</label><select name="method">${METHODS.map((m) => `<option>${m}</option>`).join("")}</select></div>
        <div class="field"><label>Reference / cheque #</label><input name="reference"></div>
      </div>
      <div class="field"><label>Note</label><input name="note" placeholder="e.g. Full year, sibling discount…"></div>`}
      <div class="table-wrap"><table><thead><tr><th>Child</th><th>Class</th><th class="num">Still owes</th><th class="num" style="width:150px">Amount for this child</th></tr></thead><tbody>
        ${kids.map((k) => `<tr><td><strong>${esc(studentName(k))}</strong></td><td>${esc(className(k.classId))}</td>
          <td class="num">${k.owes > 0 ? fmtMoney(k.owes) : `<span class="badge green">Paid</span>`}</td>
          <td class="num"><input type="number" step="0.01" min="0" data-amt="${k.id}" style="text-align:right"></td></tr>`).join("")}
        <tr><td colspan="3"><strong>Total</strong> <span class="small" id="diff"></span></td><td class="num"><strong id="sum"></strong></td></tr>
      </tbody></table></div>
      <div class="btn-row"><button type="button" class="btn secondary sm" id="auto">Split by what each child owes</button><button type="button" class="btn secondary sm" id="even">Split evenly</button></div>
      <div class="modal-foot"><button type="button" class="btn secondary" data-close>Cancel</button><button class="btn" type="submit">${orig ? "Save split" : "Save payment"}</button></div></form>`,
  });
  const inputs = [...el.querySelectorAll("[data-amt]")];
  const totalEl = el.querySelector("[name=total]");
  const total = () => (orig ? Number(orig.amount) : Number(totalEl.value) || 0);
  const sum = () => Math.round(inputs.reduce((t, i) => t + (Number(i.value) || 0), 0) * 100) / 100;
  const set = (amounts) => { inputs.forEach((i, n) => { i.value = amounts[n] ? amounts[n].toFixed(2) : ""; }); refresh(); };
  const refresh = () => {
    el.querySelector("#sum").textContent = fmtMoney(sum());
    const d = Math.round((total() - sum()) * 100) / 100;
    el.querySelector("#diff").innerHTML = !d ? "" : `<span class="error-text">${d > 0 ? `${fmtMoney(d)} not given to a child yet` : `${fmtMoney(-d)} more than the total`}</span>`;
  };
  const auto = () => set(shareOut(total(), kids));
  inputs.forEach((i) => i.oninput = refresh);
  totalEl?.addEventListener("input", auto);
  el.querySelector("#auto").onclick = auto;
  el.querySelector("#even").onclick = () => { const c = Math.round(total() * 100), n = kids.length; set(kids.map((_, i) => (Math.floor(c / n) + (i < c % n ? 1 : 0)) / 100)); };
  if (orig) set(kids.map((k) => (k.id === orig.studentId ? Number(orig.amount) : 0)));
  else if (studentId) refresh();
  onSubmit(el.querySelector("form"), async (v) => {
    if (!total()) throw new Error("Enter the total the family paid.");
    if (Math.abs(sum() - total()) > 0.001) throw new Error(`The children's amounts add up to ${fmtMoney(sum())}, but the total is ${fmtMoney(total())}.`);
    const parts = inputs.map((i) => ({ studentId: i.dataset.amt, amount: Number(i.value) || 0 })).filter((x) => x.amount);
    if (orig) {
      await api("POST", `/payments/${orig.id}/split`, { parts });
      toast("Payment split between the children");
      close();
      return window.refreshPage();
    }
    const { total: _t, ...rest } = v;
    const res = await api("POST", "/payments/family", { ...rest, parts });
    toast("Payment saved");
    close();
    showReceipt(res.payments[0], first, true, res.payments);
  });
}
