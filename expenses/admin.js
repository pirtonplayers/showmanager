const storage = firebase.storage();
// Cloud Functions are deployed to europe-west1 — the default region is us-central1, so this
// has to be requested explicitly or callable functions 404.
const functionsRegion = firebase.app().functions('europe-west1');

// ── Helpers ──────────────────────────────────────────────────────────────

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Shared .icon-btn glyph (Feather-style, matching the outline icons used elsewhere in the
// suite) — used in place of a text label for the common Delete/Remove row actions. (Copy link's
// icon is inlined directly in admin.html's static markup, not rendered from here.)
const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>';

function money(n) {
  return `£${Number(n).toFixed(2)}`;
}

function formatDate(d) {
  return d.toLocaleDateString('en-GB'); // day/month/year, not the browser locale's default
}

// receiptPaths is the current (possibly-multiple) field; receiptPath is the older single-file
// one still sitting on any expense submitted before this became an array.
function receiptPathsOf(r) {
  return r.receiptPaths || (r.receiptPath ? [r.receiptPath] : []);
}

// A single receipt is a plain link; several become a dropdown instead of a row of "View N"
// links, which stops scaling once there's more than a couple.
function receiptLinksHtml(r) {
  const paths = receiptPathsOf(r);
  if (!paths.length) return '';
  if (paths.length === 1) {
    return `<a href="#" class="receipt-link" data-view-receipt="${escapeHtml(paths[0])}" title="View receipt" aria-label="View receipt">🧾</a>`;
  }
  const options = paths.map((p, i) => `<option value="${escapeHtml(p)}">Receipt ${i + 1}</option>`).join('');
  return `
    <select class="form-control" data-view-receipt-select style="width:auto;min-width:0;padding:2px 20px 2px 6px;font-size:12px" title="View receipts">
      <option value="" selected>🧾 ${paths.length}</option>
      ${options}
    </select>`;
}

async function viewReceipt(path) {
  const img = document.getElementById('receiptViewImg');
  const link = document.getElementById('receiptViewPdfLink');
  const pdf = /\.pdf$/i.test(path || '');
  img.src = '';
  img.style.display = pdf ? 'none' : '';
  link.style.display = pdf ? '' : 'none';
  document.getElementById('receiptViewPrintBtn').style.display = pdf ? 'none' : '';
  document.getElementById('receiptViewModal').style.display = 'flex';
  try {
    const url = await storage.ref(path).getDownloadURL();
    if (pdf) link.href = url; else img.src = url;
  } catch (err) {
    closeReceiptViewModal();
    showToast(err.message, 'error');
  }
}
function closeReceiptViewModal() {
  document.getElementById('receiptViewModal').style.display = 'none';
  document.getElementById('receiptViewImg').src = '';
  document.body.classList.remove('printing-receipt');
}
// Photos only — a PDF receipt opens in the browser's own viewer, which has its own print button.
// The class (see @media print in style.css) stays on until the modal closes rather than being
// removed straight after print(), which doesn't block on every mobile browser.
document.getElementById('receiptViewPrintBtn').addEventListener('click', () => {
  const img = document.getElementById('receiptViewImg');
  if (!img.complete || !img.naturalWidth) return showToast('Receipt photo is still loading', 'info');
  document.body.classList.add('printing-receipt');
  window.print();
});
document.getElementById('receiptViewCloseBtn').addEventListener('click', closeReceiptViewModal);
document.getElementById('receiptViewModal').addEventListener('click', (e) => {
  if (e.target.id === 'receiptViewModal') closeReceiptViewModal();
});

function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const el = document.createElement('div');
  el.className = `toast-msg ${type}`;
  const text = document.createElement('span');
  text.textContent = message;
  const closeBtn = document.createElement('button');
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => el.remove());
  el.append(text, closeBtn);
  toast.appendChild(el);
  // Errors stay up until dismissed by hand — plenty of time to read and copy the message,
  // instead of it vanishing after 3.5s.
  if (type !== 'error') setTimeout(() => el.remove(), 3500);
}

// ── Auth ─────────────────────────────────────────────────────────────────

document.getElementById('togglePasswordBtn').addEventListener('click', (e) => {
  const input = document.getElementById('loginPassword');
  input.type = input.type === 'password' ? 'text' : 'password';
  e.target.style.opacity = input.type === 'text' ? '1' : '';
});

document.getElementById('loginSubmitBtn').addEventListener('click', async () => {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value.trim();
  const errorEl = document.getElementById('loginError');
  errorEl.style.display = 'none';
  try {
    await firebase.auth().signInWithEmailAndPassword(email, password);
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = 'block';
  }
});

document.getElementById('forgotPasswordLink').addEventListener('click', async (e) => {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  if (!email) { showToast('Enter your email above first', 'error'); return; }
  try {
    await firebase.auth().sendPasswordResetEmail(email);
    showToast('Password reset email sent', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('signOutBtn').addEventListener('click', () => firebase.auth().signOut());
document.getElementById('changePasswordSignOutBtn').addEventListener('click', () => firebase.auth().signOut());

let userDocUnsub = null;
let dashboardInitialized = false;

firebase.auth().onAuthStateChanged(async user => {
  if (user) {
    // Shared login (shared/auth.js): isManager or access.expensesAdmin gets in.
    const allowed = await checkAccess(user.uid, 'expensesAdmin').catch(() => null);
    if (!allowed) {
      await firebase.auth().signOut();
      document.getElementById('loginError').textContent = 'This account does not have Expenses admin access — ask a manager to grant it from the showmanager portal.';
      document.getElementById('loginError').style.display = 'block';
      document.getElementById('authGate').style.display = 'none';
      return;
    }
    mountSuiteNav(allowed, 'expensesAdmin', '../');
    document.getElementById('loginScreen').style.display = 'none';
    document.getElementById('authGate').style.display = 'none';
    document.getElementById('changePasswordEmailText').textContent = user.email;

    // Live listener, not a one-off get: flips straight to the dashboard the moment
    // mustChangePassword clears — including if it's cleared from the entry app instead of here,
    // since it's the same field on the same users/{uid} doc, not tracked separately per app.
    if (userDocUnsub) userDocUnsub();
    userDocUnsub = db.collection('users').doc(user.uid).onSnapshot(doc => {
      const data = doc.data();
      if (!data || data.mustChangePassword) {
        document.getElementById('adminApp').style.display = 'none';
        document.getElementById('changePasswordScreen').style.display = 'flex';
      } else {
        document.getElementById('changePasswordScreen').style.display = 'none';
        document.getElementById('adminApp').style.display = 'block';
        if (!dashboardInitialized) { dashboardInitialized = true; initDashboard(); }
      }
    }, err => {
      console.error(err);
      document.getElementById('adminApp').style.display = 'none';
      document.getElementById('changePasswordScreen').style.display = 'flex';
    });
  } else {
    if (userDocUnsub) { userDocUnsub(); userDocUnsub = null; }
    if (expensesUnsub) { expensesUnsub(); expensesUnsub = null; }
    dashboardInitialized = false;
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('changePasswordScreen').style.display = 'none';
    document.getElementById('adminApp').style.display = 'none';
    document.getElementById('changePasswordForm').reset();
    document.getElementById('authGate').style.display = 'none';
  }
});

document.getElementById('changePasswordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('changePasswordError');
  errorEl.textContent = '';
  const password = document.getElementById('newPasswordInput').value.trim();
  const passwordConfirm = document.getElementById('newPasswordConfirmInput').value.trim();

  if (password !== passwordConfirm) {
    errorEl.textContent = 'Passwords do not match.';
    return;
  }

  try {
    await firebase.auth().currentUser.updatePassword(password);
    await db.collection('users').doc(firebase.auth().currentUser.uid).update({ mustChangePassword: false });
    // The live listener above picks this up and moves on to the dashboard by itself.
  } catch (err) {
    errorEl.textContent = err.code === 'auth/requires-recent-login'
      ? 'Please sign out and sign in again, then retry.'
      : err.message;
  }
});

// ── Menu / tabs ──────────────────────────────────────────────────────────

document.getElementById('menuBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = document.getElementById('mainMenuDropdown').classList.toggle('open');
  // See body.menu-open in style.css — a full-viewport tap target, so there's always somewhere
  // to tap to close this even when the menu itself runs taller than the screen on a phone.
  document.body.classList.toggle('menu-open', open);
});
document.addEventListener('click', () => {
  document.getElementById('mainMenuDropdown').classList.remove('open');
  document.body.classList.remove('menu-open');
});

// The nav buttons exist twice — once in the mobile dropdown, once in the desktop sidebar —
// sharing the same data-tab values, so switching via either keeps both in sync. Pulled out into
// its own function so the show/user "View expenses" links (below) can jump to the Expenses tab
// the same way a nav click does, not just the nav buttons themselves.
function activateTab(tab) {
  document.querySelectorAll('.tab-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  document.getElementById(`tab-${tab}`).classList.add('active');
  document.getElementById('mainMenuDropdown').classList.remove('open');
  if (tab === 'users') loadExpensesUsers();
}
document.querySelectorAll('.tab-btn[data-tab]').forEach(btn => {
  btn.addEventListener('click', () => activateTab(btn.dataset.tab));
});

document.getElementById('sidebarSignOutBtn').addEventListener('click', () => firebase.auth().signOut());

const sidebarToggleBtn = document.getElementById('sidebarToggleBtn');
function applySidebarState(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed);
  sidebarToggleBtn.textContent = collapsed ? '›' : '‹';
}
applySidebarState(localStorage.getItem('expenses_sidebar_collapsed') === '1');
sidebarToggleBtn.addEventListener('click', () => {
  const collapsed = !document.body.classList.contains('sidebar-collapsed');
  applySidebarState(collapsed);
  localStorage.setItem('expenses_sidebar_collapsed', collapsed ? '1' : '0');
});

// ── State ────────────────────────────────────────────────────────────────

let shows = [];
let allExpenses = [];

async function initDashboard() {
  document.getElementById('headerVersion').textContent = typeof APP_VERSION !== 'undefined' ? `v${APP_VERSION}` : '';
  await loadShows();
  subscribeExpenses();
  await loadNotifySettings();
}

// ── Shows ────────────────────────────────────────────────────────────────

async function loadShows() {
  try {
    const snap = await db.collection('expenses_shows').get();
    shows = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } catch (err) {
    showToast(err.message, 'error');
    return;
  }
  renderShowFilter();
  renderShowList();
}

function renderShowFilter() {
  const options = '<option value="">All shows</option>' + shows.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('');
  ['filterShow', 'reportFilterShow'].forEach(id => {
    const sel = document.getElementById(id);
    const current = sel.value;
    sel.innerHTML = options;
    sel.value = current;
  });
}

function renderShowList() {
  const el = document.getElementById('showList');
  el.innerHTML = shows.map(s => `
    <div class="item-row ${s.active ? '' : 'inactive'}">
      <div class="item-name">${escapeHtml(s.name)}</div>
      <div class="item-actions">
        <label style="display:flex;align-items:center;gap:6px;font-size:13px">
          <input type="checkbox" data-toggle-show="${s.id}" ${s.active ? 'checked' : ''}> Active
        </label>
        <button class="btn btn-secondary btn-sm" data-view-show-expenses="${s.id}">View expenses</button>
        <button class="icon-btn icon-btn-danger" data-delete-show="${s.id}" title="Remove" aria-label="Remove">${ICON_TRASH}</button>
      </div>
    </div>
  `).join('') || '<p class="empty-state">No shows yet — add one above.</p>';
}

window.openAddShowModal = function() {
  document.getElementById('addShowForm').reset();
  document.getElementById('addShowModal').style.display = 'flex';
  document.getElementById('newShowName').focus();
};

window.closeAddShowModal = function() {
  document.getElementById('addShowModal').style.display = 'none';
};

document.getElementById('addShowModal').addEventListener('click', (e) => {
  if (e.target.id === 'addShowModal') closeAddShowModal();
});

document.getElementById('addShowForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('newShowName').value.trim();
  if (!name) return;
  try {
    await db.collection('expenses_shows').add({
      name,
      active: true,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    closeAddShowModal();
    showToast('Show added', 'success');
    await loadShows();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('showList').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-toggle-show]')) return;
  const id = e.target.getAttribute('data-toggle-show');
  try {
    await db.collection('expenses_shows').doc(id).update({ active: e.target.checked });
    await loadShows();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Expenses keep their own copy of the show's name, so a show going away never breaks how a past
// expense displays — it just drops out of the entry form's show picker. But an UNPAID one still
// needs that show around (it's how it gets found/paid), so removal is blocked outright while any
// exist; a show with only paid expenses offers removing them alongside it instead of a bare
// confirm(), since that's a real choice (they're not otherwise cleaned up by removing the show).
let deleteShowId = null;

function openDeleteShowModal(id) {
  const show = shows.find(s => s.id === id);
  if (!show) return;
  deleteShowId = id;
  const showExpenses = allExpenses.filter(e => e.showId === id);
  const unpaidCount = showExpenses.filter(e => !e.paid).length;
  const paidCount = showExpenses.length - unpaidCount;

  document.getElementById('deleteShowName').textContent = show.name;
  const msgEl = document.getElementById('deleteShowMessage');
  const confirmBtn = document.getElementById('deleteShowConfirmBtn');
  const withExpensesBtn = document.getElementById('deleteShowWithExpensesBtn');

  if (unpaidCount > 0) {
    const plural = unpaidCount === 1 ? '' : 's';
    msgEl.textContent = `Can't remove — ${unpaidCount} unpaid expense${plural} ${unpaidCount === 1 ? 'is' : 'are'} still recorded against this show. Mark ${unpaidCount === 1 ? 'it' : 'them'} paid, or delete ${unpaidCount === 1 ? 'it' : 'them'}, first.`;
    confirmBtn.style.display = 'none';
    withExpensesBtn.style.display = 'none';
  } else if (paidCount > 0) {
    const plural = paidCount === 1 ? '' : 's';
    msgEl.textContent = `This show has ${paidCount} paid expense${plural} recorded against it. Removing just the show leaves ${paidCount === 1 ? 'it' : 'them'} in place — or remove both together.`;
    confirmBtn.style.display = '';
    confirmBtn.textContent = 'Remove show only';
    withExpensesBtn.style.display = '';
    withExpensesBtn.textContent = `Remove show + ${paidCount} expense${plural}`;
  } else {
    msgEl.textContent = 'No expenses are recorded against it.';
    confirmBtn.style.display = '';
    confirmBtn.textContent = 'Remove show';
    withExpensesBtn.style.display = 'none';
  }

  document.getElementById('deleteShowModal').style.display = 'flex';
}

function closeDeleteShowModal() {
  document.getElementById('deleteShowModal').style.display = 'none';
  deleteShowId = null;
}
document.getElementById('deleteShowCloseBtn').addEventListener('click', closeDeleteShowModal);
document.getElementById('deleteShowCancelBtn').addEventListener('click', closeDeleteShowModal);
document.getElementById('deleteShowModal').addEventListener('click', (e) => {
  if (e.target.id === 'deleteShowModal') closeDeleteShowModal();
});

document.getElementById('showList').addEventListener('click', (e) => {
  // .closest(), not .matches() — the delete button's icon is an inline <svg>, so a click can
  // land on that (or its child path) rather than the <button> itself.
  const deleteBtn = e.target.closest('[data-delete-show]');
  if (deleteBtn) {
    openDeleteShowModal(deleteBtn.getAttribute('data-delete-show'));
    return;
  }
  if (e.target.matches('[data-view-show-expenses]')) {
    openShowExpenses(e.target.getAttribute('data-view-show-expenses'));
  }
});

// Jumps to the Expenses tab pre-filtered to just this show (every status, not just Unpaid, so
// "view this show's expenses" actually shows all of them).
function openShowExpenses(showId) {
  document.getElementById('filterShow').value = showId;
  document.getElementById('filterUser').value = '';
  document.getElementById('filterUnpaidCheck').checked = true;
  document.getElementById('filterPaidCheck').checked = true;
  renderExpenseList();
  activateTab('dashboard');
}

document.getElementById('deleteShowConfirmBtn').addEventListener('click', async () => {
  if (!deleteShowId) return;
  try {
    await db.collection('expenses_shows').doc(deleteShowId).delete();
    showToast('Show removed', 'success');
    closeDeleteShowModal();
    await loadShows();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('deleteShowWithExpensesBtn').addEventListener('click', async () => {
  if (!deleteShowId) return;
  const id = deleteShowId;
  try {
    const showExpenses = allExpenses.filter(e => e.showId === id);
    await Promise.all(showExpenses.map(async (row) => {
      await db.collection('expenses').doc(row.id).delete();
      receiptPathsOf(row).forEach(p => storage.ref(p).delete().catch(() => {}));
    }));
    await db.collection('expenses_shows').doc(id).delete();
    showToast('Show and its expenses removed', 'success');
    closeDeleteShowModal();
    await loadShows();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ── Expenses ─────────────────────────────────────────────────────────────

let expensesUnsub = null;

// Live listener, not a one-off get: a player submitting, or another manager marking something
// paid, shows up here immediately — no manual reload needed.
function subscribeExpenses() {
  if (expensesUnsub) expensesUnsub();
  expensesUnsub = db.collection('expenses').onSnapshot(snap => {
    allExpenses = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    renderUserFilter();
    renderSummary();
    renderExpenseList();
    renderReports();
  }, err => {
    console.error(err);
    showToast(err.message, 'error');
  });
}

// Keyed by email (always unique, unlike name) — same key openUserExpenses() already used with
// this field back when it was a free-text search box.
function renderUserFilter() {
  const sel = document.getElementById('filterUser');
  const current = sel.value;
  const byEmail = new Map();
  allExpenses.forEach(e => { if (!byEmail.has(e.userEmail)) byEmail.set(e.userEmail, e.userName); });
  const people = [...byEmail.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  sel.innerHTML = '<option value="">All submitters</option>' +
    people.map(([email, name]) => `<option value="${escapeHtml(email)}">${escapeHtml(name)}</option>`).join('');
  sel.value = current;
}

function renderSummary() {
  const unpaidExpenses = allExpenses.filter(e => !e.paid);
  const unpaid = unpaidExpenses.reduce((sum, e) => sum + Number(e.amount), 0);
  document.getElementById('summaryCards').innerHTML = `
    <div class="summary-card" style="cursor:pointer" onclick="showUnpaidOnly()" title="Show unpaid expenses">
      <div class="snum">${money(unpaid)}</div><div class="slabel">Unpaid (${unpaidExpenses.length} expense${unpaidExpenses.length === 1 ? '' : 's'})</div>
    </div>
  `;
}

// Jumps to the unpaid list from the summary card above — clears the other filters (show/
// submitter) rather than layering on top of whatever was already selected, since the card's own
// total is always the suite-wide unpaid figure, not scoped to any filter already in place.
window.showUnpaidOnly = function() {
  document.getElementById('filterShow').value = '';
  document.getElementById('filterUser').value = '';
  document.getElementById('filterUnpaidCheck').checked = true;
  document.getElementById('filterPaidCheck').checked = false;
  renderExpenseList();
};

function filteredExpenses() {
  const showId = document.getElementById('filterShow').value;
  const user = document.getElementById('filterUser').value; // an email now, not free text — see renderUserFilter()
  const showUnpaid = document.getElementById('filterUnpaidCheck').checked;
  const showPaid = document.getElementById('filterPaidCheck').checked;
  return allExpenses.filter(e => {
    if (showId && e.showId !== showId) return false;
    if (e.paid ? !showPaid : !showUnpaid) return false;
    if (user && e.userEmail !== user) return false;
    return true;
  });
}

// Which rows' own checkbox is ticked, for the bulk Delete selected button — a Set rather than
// tracking it on each row's own data, since filtering/live updates rebuild the table constantly
// and this needs to survive that. Pruned to whatever still exists in allExpenses on every
// render, so ticking a row then deleting it via its own icon-btn doesn't leave a stale id
// sitting around forever (harmless — Firestore's delete() on an already-gone doc is a silent
// no-op — but there's no reason to let it accumulate).
let selectedExpenseIds = new Set();

function renderExpenseList() {
  // Bulk delete is for cleaning up old paid records — an unpaid expense doesn't even get a
  // checkbox, so there's no way to select (and so no risk of bulk-deleting) one by mistake.
  selectedExpenseIds = new Set([...selectedExpenseIds].filter(id => allExpenses.some(r => r.id === id && r.paid)));
  const rows = filteredExpenses();
  const container = document.getElementById('expenseGroupedList');

  if (!rows.length) {
    container.innerHTML = '<p class="empty-state" style="padding:16px;text-align:center">No expenses match these filters.</p>';
  } else {
    // Grouped by submitter (email — always unique, unlike name) so a long mixed list doesn't have
    // to be scanned row by row to find one person's expenses; each group keeps filteredExpenses()'
    // own most-recent-first order (allExpenses is sorted that way once, in subscribeExpenses).
    const groups = new Map();
    rows.forEach(r => {
      if (!groups.has(r.userEmail)) groups.set(r.userEmail, { name: r.userName, email: r.userEmail, rows: [], total: 0 });
      const g = groups.get(r.userEmail);
      g.rows.push(r);
      g.total += Number(r.amount);
    });
    const sortedGroups = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));

    container.innerHTML = sortedGroups.map(g => `
      <div class="expense-user-group">
        <div class="expense-user-header">
          <div class="eu-identity">
            <div class="eu-name">${escapeHtml(g.name)}</div>
            <div class="eu-email">${escapeHtml(g.email)}</div>
          </div>
          <div class="eu-actions">
            <div class="eu-total">${money(g.total)}</div>
            ${g.rows.some(r => !r.paid) ? `<button type="button" class="btn btn-primary btn-sm" data-mark-paid-email="${escapeHtml(g.email)}">Mark as paid</button>` : ''}
          </div>
        </div>
        ${g.rows.map(r => `
          <div class="expense-row">
            <div class="er-main">${r.referenceNumber ? `<span class="er-ref">#${r.referenceNumber}</span> · ` : ''}${r.showName ? `<span class="er-show">${escapeHtml(r.showName)}</span> · ` : ''}${escapeHtml(r.description)}</div>
            <div class="er-line">
              <span class="er-date">${r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : ''}</span>
              <span class="er-amount${r.paid ? '' : ' unpaid'}">${money(r.amount)}</span>
              <span class="badge ${r.paid ? 'badge-success' : 'badge-warning'}">${r.paid ? 'Paid' : 'Unpaid'}</span>
              ${receiptLinksHtml(r)}
              ${r.paid ? `<input type="checkbox" data-select-expense="${r.id}" ${selectedExpenseIds.has(r.id) ? 'checked' : ''} title="Select" style="margin-left:auto">` : ''}
              <button class="icon-btn icon-btn-danger" data-delete-expense="${r.id}" title="Delete" aria-label="Delete" style="${r.paid ? '' : 'margin-left:auto'}">${ICON_TRASH}</button>
            </div>
          </div>
        `).join('')}
      </div>
    `).join('');
  }

  const paidRows = rows.filter(r => r.paid);
  const selectAll = document.getElementById('expenseSelectAll');
  selectAll.closest('label').style.visibility = paidRows.length ? '' : 'hidden'; // nothing to select against the default Unpaid-only filter
  selectAll.checked = paidRows.length > 0 && paidRows.every(r => selectedExpenseIds.has(r.id));
  updateDeleteSelectedBtn();
}

function updateDeleteSelectedBtn() {
  const btn = document.getElementById('deleteSelectedBtn');
  btn.style.display = selectedExpenseIds.size ? '' : 'none';
  btn.textContent = `Delete selected (${selectedExpenseIds.size})`;
}

document.getElementById('expenseSelectAll').addEventListener('change', (e) => {
  filteredExpenses().filter(r => r.paid).forEach(r => {
    if (e.target.checked) selectedExpenseIds.add(r.id); else selectedExpenseIds.delete(r.id);
  });
  renderExpenseList();
});

document.getElementById('deleteSelectedBtn').addEventListener('click', async () => {
  const ids = [...selectedExpenseIds];
  if (!ids.length) return;
  if (!confirm(`Delete ${ids.length} selected expense${ids.length === 1 ? '' : 's'}? This cannot be undone.`)) return;
  const btn = document.getElementById('deleteSelectedBtn');
  btn.disabled = true;
  try {
    for (const id of ids) {
      const row = allExpenses.find(r => r.id === id);
      await db.collection('expenses').doc(id).delete();
      if (row) receiptPathsOf(row).forEach(p => storage.ref(p).delete().catch(() => {}));
    }
    selectedExpenseIds.clear();
    showToast(`${ids.length} expense${ids.length === 1 ? '' : 's'} deleted`, 'success');
    // The live listener in subscribeExpenses re-renders as soon as the writes land.
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

['filterShow', 'filterUser', 'filterUnpaidCheck', 'filterPaidCheck'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderExpenseList);
  document.getElementById(id).addEventListener('change', renderExpenseList);
});

document.getElementById('expenseGroupedList').addEventListener('change', (e) => {
  if (e.target.matches('[data-select-expense]')) {
    const id = e.target.getAttribute('data-select-expense');
    if (e.target.checked) selectedExpenseIds.add(id); else selectedExpenseIds.delete(id);
    // Just the select-all checkbox + button, not a full re-render — that'd rebuild every row's
    // own checkbox mid-click, right under the one just ticked.
    const paidRows = filteredExpenses().filter(r => r.paid);
    document.getElementById('expenseSelectAll').checked = paidRows.length > 0 && paidRows.every(r => selectedExpenseIds.has(r.id));
    updateDeleteSelectedBtn();
    return;
  }
  if (!e.target.matches('[data-view-receipt-select]')) return;
  const path = e.target.value;
  e.target.value = '';
  if (path) viewReceipt(path);
});

document.getElementById('expenseGroupedList').addEventListener('click', async (e) => {
  const deleteBtn = e.target.closest('[data-delete-expense]'); // icon-btn's <svg> is the actual click target
  if (deleteBtn) {
    if (!confirm('Delete this expense? This cannot be undone.')) return;
    const id = deleteBtn.getAttribute('data-delete-expense');
    const row = allExpenses.find(r => r.id === id);
    try {
      await db.collection('expenses').doc(id).delete();
      if (row) receiptPathsOf(row).forEach(p => storage.ref(p).delete().catch(() => {}));
      // The live listener in subscribeExpenses re-renders as soon as the write lands.
    } catch (err) {
      showToast(err.message, 'error');
    }
    return;
  }
  if (e.target.matches('[data-view-receipt]')) {
    e.preventDefault();
    viewReceipt(e.target.getAttribute('data-view-receipt'));
    return;
  }
  const markPaidBtn = e.target.closest('[data-mark-paid-email]');
  if (markPaidBtn) openMarkPaidModalFor(markPaidBtn.getAttribute('data-mark-paid-email'));
});

// ── Export ───────────────────────────────────────────────────────────────

// Loaded lazily on first actual export rather than a static <script> tag on every single
// page load — xlsx.full.min.js is a heavy library (over a second to fetch on a slow
// connection) for a feature most visits to this page never touch at all.
const XLSX_LIB_URL = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';

document.getElementById('exportBtn').addEventListener('click', async () => {
  try {
    await loadScript(XLSX_LIB_URL, 'XLSX');
  } catch(e) {
    showToast(e.message, 'error');
    return;
  }
  const rows = filteredExpenses().map(r => ({
    Ref: r.referenceNumber || '',
    Show: r.showName || '',
    Description: r.description,
    Amount: Number(r.amount),
    Name: r.userName,
    Email: r.userEmail,
    Status: r.paid ? 'Paid' : 'Unpaid',
    'Paid At': r.paidAt?.toDate ? formatDate(r.paidAt.toDate()) : '',
    Submitted: r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : '',
  }));
  if (!rows.length) { showToast('Nothing to export with the current filters', 'info'); return; }
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [{ wch: 8 }, { wch: 22 }, { wch: 32 }, { wch: 10 }, { wch: 20 }, { wch: 28 }, { wch: 10 }, { wch: 14 }, { wch: 14 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Expenses');
  XLSX.writeFile(wb, `expenses-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

// ── Reports ──────────────────────────────────────────────────────────────

function summarize(rows) {
  const total = rows.reduce((sum, e) => sum + Number(e.amount), 0);
  const unpaid = rows.filter(e => !e.paid).reduce((sum, e) => sum + Number(e.amount), 0);
  return { count: rows.length, total, unpaid, paid: total - unpaid };
}

function reportFilteredExpenses() {
  const showId = document.getElementById('reportFilterShow').value;
  const paid = document.getElementById('reportFilterPaid').value;
  const from = document.getElementById('reportFilterFrom').value;
  const to = document.getElementById('reportFilterTo').value;
  const fromDate = from ? new Date(`${from}T00:00:00`) : null;
  const toDate = to ? new Date(`${to}T23:59:59`) : null;

  return allExpenses.filter(e => {
    if (showId && e.showId !== showId) return false;
    if (paid !== '' && String(e.paid ? 1 : 0) !== paid) return false;
    const created = e.createdAt?.toDate ? e.createdAt.toDate() : null;
    if (fromDate && (!created || created < fromDate)) return false;
    if (toDate && (!created || created > toDate)) return false;
    return true;
  });
}

function byShowReport(rows) {
  return shows.map(s => ({ name: s.name, ...summarize(rows.filter(e => e.showId === s.id)) }))
    .filter(r => r.count > 0);
}

function byUserReport(rows) {
  const byEmail = new Map();
  rows.forEach(e => {
    if (!byEmail.has(e.userEmail)) byEmail.set(e.userEmail, { name: e.userName, email: e.userEmail, rows: [] });
    byEmail.get(e.userEmail).rows.push(e);
  });
  return [...byEmail.values()]
    .map(u => ({ name: u.name, email: u.email, ...summarize(u.rows) }))
    .sort((a, b) => b.total - a.total);
}

// Mileage claims only (isTravel — see travelDescription in app.js). The date is when the claim
// was submitted; claims don't record a separate journey date.
function mileageRows(rows) {
  return rows.filter(e => e.isTravel);
}

function totalMiles(rows) {
  return rows.reduce((sum, e) => sum + Number(e.miles || 0), 0);
}

function mileageByUserReport(rows) {
  const claims = mileageRows(rows);
  return byUserReport(claims).map(u => ({ ...u, miles: totalMiles(claims.filter(e => e.userEmail === u.email)) }))
    .sort((a, b) => b.miles - a.miles);
}

function renderMileageReport(rows) {
  const claims = mileageRows(rows);
  const empty = cols => `<tr><td colspan="${cols}" class="empty-state">No mileage claims match these filters.</td></tr>`;
  const summaryCells = r => `
      <td class="amount-cell">${r.count}</td>
      <td class="amount-cell">${r.miles}</td>
      <td class="amount-cell">${money(r.total)}</td>
      <td class="amount-cell${r.unpaid ? ' unpaid' : ''}">${money(r.unpaid)}</td>
      <td class="amount-cell">${money(r.paid)}</td>`;

  document.getElementById('reportMileageByUserBody').innerHTML = mileageByUserReport(rows).map(r => `
    <tr>
      <td>${escapeHtml(r.name)}</td>
      <td>${escapeHtml(r.email)}</td>${summaryCells(r)}
    </tr>
  `).join('') || empty(7);

  document.getElementById('reportMileageFoot').innerHTML = claims.length ? `
    <tr style="font-weight:700">
      <td colspan="2">Total</td>${summaryCells({ ...summarize(claims), miles: totalMiles(claims) })}
    </tr>
  ` : '';

  document.getElementById('reportMileageClaimsFoot').innerHTML = claims.length ? `
    <tr style="font-weight:700">
      <td colspan="5">Total</td>
      <td class="amount-cell">${totalMiles(claims)}</td>
      <td></td>
      <td class="amount-cell">${money(summarize(claims).total)}</td>
      <td></td>
    </tr>
  ` : '';

  document.getElementById('reportMileageBody').innerHTML = claims.map(r => `
    <tr>
      <td>${r.referenceNumber ? '#' + r.referenceNumber : '—'}</td>
      <td>${r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : ''}</td>
      <td>${escapeHtml(r.userName)}</td>
      <td>${escapeHtml(r.showName || '—')}</td>
      <td>${escapeHtml(r.reason || '')}</td>
      <td class="amount-cell">${escapeHtml(r.miles)}</td>
      <td class="amount-cell">${escapeHtml(r.pencePerMile)}p</td>
      <td class="amount-cell${r.paid ? '' : ' unpaid'}">${money(r.amount)}</td>
      <td><span class="badge ${r.paid ? 'badge-success' : 'badge-warning'}">${r.paid ? 'Paid' : 'Unpaid'}</span></td>
    </tr>
  `).join('') || empty(9);
}

function renderReports() {
  const rows = reportFilteredExpenses();
  renderMileageReport(rows);

  document.getElementById('reportByShowBody').innerHTML = byShowReport(rows).map(r => `
    <tr>
      <td>${escapeHtml(r.name)}</td>
      <td class="amount-cell">${r.count}</td>
      <td class="amount-cell">${money(r.total)}</td>
      <td class="amount-cell${r.unpaid ? ' unpaid' : ''}">${money(r.unpaid)}</td>
      <td class="amount-cell">${money(r.paid)}</td>
    </tr>
  `).join('') || `<tr><td colspan="5" class="empty-state">No expenses match these filters.</td></tr>`;

  document.getElementById('reportByUserBody').innerHTML = byUserReport(rows).map(r => `
    <tr>
      <td>${escapeHtml(r.name)}</td>
      <td>${escapeHtml(r.email)}</td>
      <td class="amount-cell">${r.count}</td>
      <td class="amount-cell">${money(r.total)}</td>
      <td class="amount-cell${r.unpaid ? ' unpaid' : ''}">${money(r.unpaid)}</td>
      <td class="amount-cell">${money(r.paid)}</td>
    </tr>
  `).join('') || `<tr><td colspan="6" class="empty-state">No expenses match these filters.</td></tr>`;

  document.getElementById('reportDetailBody').innerHTML = rows.map(r => `
    <tr>
      <td>${r.referenceNumber ? '#' + r.referenceNumber : '—'}</td>
      <td>${escapeHtml(r.showName || '—')}</td>
      <td>${escapeHtml(r.description)}</td>
      <td>${escapeHtml(r.userName)}<br><span class="muted">${escapeHtml(r.userEmail)}</span></td>
      <td>${receiptLinksHtml(r)}</td>
      <td>${r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : ''}</td>
      <td class="amount-cell${r.paid ? '' : ' unpaid'}">${money(r.amount)}</td>
      <td><span class="badge ${r.paid ? 'badge-success' : 'badge-warning'}">${r.paid ? 'Paid' : 'Unpaid'}</span></td>
    </tr>
  `).join('') || `<tr><td colspan="8" class="empty-state">No expenses match these filters.</td></tr>`;
}

['reportFilterShow', 'reportFilterFrom', 'reportFilterTo', 'reportFilterPaid'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderReports);
  document.getElementById(id).addEventListener('change', renderReports);
});

document.getElementById('reportFilterClearBtn').addEventListener('click', () => {
  document.getElementById('reportFilterShow').value = '';
  document.getElementById('reportFilterFrom').value = '';
  document.getElementById('reportFilterTo').value = '';
  document.getElementById('reportFilterPaid').value = '';
  renderReports();
});

document.getElementById('reportDetailBody').addEventListener('click', (e) => {
  if (!e.target.matches('[data-view-receipt]')) return;
  e.preventDefault();
  viewReceipt(e.target.getAttribute('data-view-receipt'));
});

document.getElementById('reportDetailBody').addEventListener('change', (e) => {
  if (!e.target.matches('[data-view-receipt-select]')) return;
  const path = e.target.value;
  e.target.value = '';
  if (path) viewReceipt(path);
});

// window.print() + a print-only stylesheet (see @media print in style.css) — same approach as
// budget's own Print/PDF, rather than a separate PDF-generating library: the browser's own
// "Save as PDF" print destination already covers that.
document.getElementById('printReportBtn').addEventListener('click', () => {
  const showName = document.getElementById('reportFilterShow').selectedOptions[0]?.textContent || 'All shows';
  const from = document.getElementById('reportFilterFrom').value;
  const to = document.getElementById('reportFilterTo').value;
  const dateRange = (from || to) ? `${from ? formatDate(new Date(from)) : 'the start'} – ${to ? formatDate(new Date(to)) : 'now'}` : 'All dates';
  const paid = document.getElementById('reportFilterPaid').value;
  const paidLabel = paid === '1' ? 'Paid only' : paid === '0' ? 'Unpaid only' : 'Paid + Unpaid';
  document.getElementById('printReportMeta').textContent =
    `${showName} · ${dateRange} · ${paidLabel} · Generated ${formatDate(new Date())}`;
  window.print();
});

document.getElementById('exportReportBtn').addEventListener('click', async () => {
  const rows = reportFilteredExpenses();
  if (!rows.length) { showToast('Nothing to export with the current filters', 'info'); return; }
  try {
    await loadScript(XLSX_LIB_URL, 'XLSX');
  } catch(e) {
    showToast(e.message, 'error');
    return;
  }

  const wb = XLSX.utils.book_new();

  const byShow = byShowReport(rows).map(r => ({
    Show: r.name, Expenses: r.count, Total: r.total, Unpaid: r.unpaid, Paid: r.paid,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byShow), 'By Show');

  const byUser = byUserReport(rows).map(r => ({
    Name: r.name, Email: r.email, Expenses: r.count, Total: r.total, Unpaid: r.unpaid, Paid: r.paid,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byUser), 'By Submitter');

  const detail = rows.map(r => ({
    Ref: r.referenceNumber || '',
    Show: r.showName || '',
    Description: r.description,
    Amount: Number(r.amount),
    Name: r.userName,
    Email: r.userEmail,
    Status: r.paid ? 'Paid' : 'Unpaid',
    'Paid At': r.paidAt?.toDate ? formatDate(r.paidAt.toDate()) : '',
    Submitted: r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Detail');

  const mileageByUser = mileageByUserReport(rows).map(r => ({
    Name: r.name, Email: r.email, Journeys: r.count, Miles: r.miles, Total: r.total, Unpaid: r.unpaid, Paid: r.paid,
  }));
  const mileageTotals = summarize(mileageRows(rows));
  const allMiles = totalMiles(mileageRows(rows));
  if (mileageByUser.length) {
    mileageByUser.push({ Name: 'Total', Journeys: mileageTotals.count, Miles: allMiles, Total: mileageTotals.total, Unpaid: mileageTotals.unpaid, Paid: mileageTotals.paid });
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mileageByUser), 'Mileage By Submitter');

  const mileage = mileageRows(rows).map(r => ({
    Ref: r.referenceNumber || '',
    Date: r.createdAt?.toDate ? formatDate(r.createdAt.toDate()) : '',
    Name: r.userName,
    Email: r.userEmail,
    Show: r.showName || '',
    Reason: r.reason || '',
    Miles: Number(r.miles),
    'Pence Per Mile': Number(r.pencePerMile),
    Amount: Number(r.amount),
    Status: r.paid ? 'Paid' : 'Unpaid',
  }));
  if (mileage.length) mileage.push({ Ref: 'Total', Miles: allMiles, Amount: mileageTotals.total });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(mileage), 'Mileage Claims');

  XLSX.writeFile(wb, `expenses-report-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

// ── Settings — notification emails ──────────────────────────────────────

let notifyEmails = [];

async function loadNotifySettings() {
  try {
    const doc = await db.collection('expenses_config').doc('settings').get();
    notifyEmails = doc.exists ? (doc.data().notifyEmails || []) : [];
    document.getElementById('fromEmailInput').value = doc.exists ? (doc.data().fromEmail || '') : '';
  } catch (err) {
    showToast(err.message, 'error');
    return;
  }
  renderNotifyEmailList();
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

document.getElementById('checkStorageUsageBtn').addEventListener('click', async () => {
  const btn = document.getElementById('checkStorageUsageBtn');
  const resultEl = document.getElementById('storageUsageResult');
  btn.disabled = true;
  resultEl.textContent = 'Checking…';
  try {
    const result = await functionsRegion.httpsCallable('getStorageUsage')();
    const { totalBytes, fileCount } = result.data;
    resultEl.textContent = `${formatBytes(totalBytes)} used across ${fileCount} receipt file${fileCount === 1 ? '' : 's'}.`;
  } catch (err) {
    resultEl.textContent = '';
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('fromEmailForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fromEmail = document.getElementById('fromEmailInput').value.trim();
  try {
    await db.collection('expenses_config').doc('settings').set({ fromEmail }, { merge: true });
    showToast('Saved', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function renderNotifyEmailList() {
  const el = document.getElementById('notifyEmailList');
  el.innerHTML = notifyEmails.map(email => `
    <div class="item-row">
      <div class="item-name">${escapeHtml(email)}</div>
      <div class="item-actions">
        <button class="icon-btn icon-btn-danger" data-remove-notify-email="${escapeHtml(email)}" title="Remove" aria-label="Remove">${ICON_TRASH}</button>
      </div>
    </div>
  `).join('') || '<p class="empty-state">No notification emails yet — add one above.</p>';
}

document.getElementById('addNotifyEmailForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('newNotifyEmail');
  const email = input.value.trim();
  if (!email) return;
  try {
    await db.collection('expenses_config').doc('settings').set({
      notifyEmails: firebase.firestore.FieldValue.arrayUnion(email),
    }, { merge: true });
    input.value = '';
    showToast('Email added', 'success');
    await loadNotifySettings();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('notifyEmailList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-remove-notify-email]'); // icon-btn's <svg> is the actual click target
  if (!btn) return;
  const email = btn.getAttribute('data-remove-notify-email');
  try {
    await db.collection('expenses_config').doc('settings').set({
      notifyEmails: firebase.firestore.FieldValue.arrayRemove(email),
    }, { merge: true });
    await loadNotifySettings();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// ── Mark expenses as paid ────────────────────────────────────────────────
// Choose a person, tick which of their outstanding expenses to pay, one email covers the whole
// batch — replaces the old per-row "Paid" checkbox, which fired a separate email per expense
// (the same bug notifyExpensesSubmitted fixed on the submitting side).

function outstandingByPerson() {
  const map = new Map();
  for (const e of allExpenses) {
    if (e.paid) continue;
    if (!map.has(e.userEmail)) map.set(e.userEmail, { name: e.userName, email: e.userEmail, total: 0, expenses: [] });
    const entry = map.get(e.userEmail);
    entry.total += Number(e.amount);
    entry.expenses.push(e);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function closeMarkPaidModal() {
  document.getElementById('markPaidModal').style.display = 'none';
}

function updateMarkPaidTotal() {
  const person = outstandingByPerson().find(p => p.email === document.getElementById('markPaidPersonSelect').value);
  const submitBtn = document.getElementById('markPaidSubmitBtn');
  if (!person) { submitBtn.style.display = 'none'; return; }
  const checkedIds = [...document.querySelectorAll('[data-mark-paid-check]:checked')].map(cb => cb.getAttribute('data-mark-paid-check'));
  const total = person.expenses.filter(exp => checkedIds.includes(exp.id)).reduce((sum, exp) => sum + Number(exp.amount), 0);
  document.getElementById('markPaidTotalText').textContent = money(total);
  submitBtn.textContent = `Mark ${checkedIds.length} as paid`;
  submitBtn.disabled = checkedIds.length === 0;
}

// Shared by the person <select>'s own change handler and openMarkPaidModalFor below (which
// pre-selects whichever person the outer Expenses filter is already narrowed to, since that's
// the whole reason the button appeared in the first place — no need to make them choose again).
function selectMarkPaidPerson(email) {
  const listEl = document.getElementById('markPaidExpenseList');
  const totalRow = document.getElementById('markPaidTotalRow');
  const submitBtn = document.getElementById('markPaidSubmitBtn');
  document.getElementById('markPaidPersonSelect').value = email;
  const person = outstandingByPerson().find(p => p.email === email);
  if (!person) {
    listEl.innerHTML = '';
    totalRow.style.display = 'none';
    submitBtn.style.display = 'none';
    return;
  }
  listEl.innerHTML = person.expenses.map(exp => `
    <label class="item-row" style="cursor:pointer;margin-bottom:8px">
      <input type="checkbox" data-mark-paid-check="${exp.id}" checked>
      <div class="item-name" style="flex:1">${exp.referenceNumber ? `#${exp.referenceNumber} · ` : ''}${escapeHtml(exp.showName)}: ${escapeHtml(exp.description)}</div>
      <div>${money(exp.amount)}</div>
    </label>
  `).join('');
  totalRow.style.display = 'flex';
  submitBtn.style.display = 'block';
  updateMarkPaidTotal();
}

// Shared by each group's own "Mark as paid" button (renderExpenseList) — jumps straight to that
// person's list instead of making them choose again from the modal's own (otherwise-empty)
// person picker.
function openMarkPaidModalFor(email) {
  const people = outstandingByPerson();
  document.getElementById('markPaidPersonSelect').innerHTML = '<option value="">Choose a person…</option>' +
    people.map(p => `<option value="${escapeHtml(p.email)}">${escapeHtml(p.name)} (${money(p.total)})</option>`).join('');
  document.getElementById('markPaidExpenseList').innerHTML = '';
  document.getElementById('markPaidTotalRow').style.display = 'none';
  document.getElementById('markPaidSubmitBtn').style.display = 'none';
  document.getElementById('markPaidModal').style.display = 'flex';
  if (email) selectMarkPaidPerson(email);
}

document.getElementById('markPaidCloseBtn').addEventListener('click', closeMarkPaidModal);
document.getElementById('markPaidModal').addEventListener('click', (e) => {
  if (e.target.id === 'markPaidModal') closeMarkPaidModal();
});

document.getElementById('markPaidPersonSelect').addEventListener('change', (e) => {
  selectMarkPaidPerson(e.target.value);
});

document.getElementById('markPaidExpenseList').addEventListener('change', (e) => {
  if (e.target.matches('[data-mark-paid-check]')) updateMarkPaidTotal();
});

document.getElementById('markPaidSubmitBtn').addEventListener('click', async () => {
  const btn = document.getElementById('markPaidSubmitBtn');
  const ids = [...document.querySelectorAll('[data-mark-paid-check]:checked')].map(cb => cb.getAttribute('data-mark-paid-check'));
  if (!ids.length) return;
  btn.disabled = true;
  try {
    for (const id of ids) {
      await db.collection('expenses').doc(id).update({ paid: true, paidAt: firebase.firestore.FieldValue.serverTimestamp() });
    }
    // One summary email for the whole batch — see notifyExpensesPaid.
    await functionsRegion.httpsCallable('notifyExpensesPaid')({ ids });
    showToast(`Marked ${ids.length} expense${ids.length === 1 ? '' : 's'} as paid`, 'success');
    closeMarkPaidModal();
    // The live listener in subscribeExpenses re-renders as soon as each write lands.
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
});

// ── Users (expenses-only) ────────────────────────────────────────────────
// A quick way for an expenses admin to onboard a player without going through the portal:
// creates an access.expenses-only login (createExpensesUser — expensesAdmin-scoped, can't grant
// anything broader), then offers the entry link to copy or email straight away. Broader access
// changes (Expenses admin, other apps, Manager) and managing existing accounts still live in
// the portal's Users screen only.

// One modal, two modes — _editingExpensesUserId null means "add", set means "edit that user".
let _editingExpensesUserId = null;

window.openAddExpensesUserModal = function() {
  _editingExpensesUserId = null;
  document.getElementById('userModalTitle').textContent = 'Add a user';
  document.getElementById('addUserBtn').textContent = '+ Add user';
  document.getElementById('addUserForm').reset();
  document.getElementById('newUserCreateOnlyFields').style.display = '';
  document.getElementById('editUserAccessGroup').style.display = 'none';
  resetMemberPicker();
  document.getElementById('addUserError').textContent = '';
  document.getElementById('addUserModal').style.display = 'flex';
  loadMemberDirectory();
};

window.openEditExpensesUserModal = function(id) {
  const user = expensesUsers.find(u => u.id === id);
  if (!user) return;
  _editingExpensesUserId = id;
  document.getElementById('userModalTitle').textContent = 'Edit user';
  document.getElementById('addUserBtn').textContent = 'Save changes';
  document.getElementById('addUserForm').reset();
  document.getElementById('newUserName').value = user.name || '';
  document.getElementById('newUserCreateOnlyFields').style.display = 'none';
  // Editing an existing user is always direct Name — the member picker only applies when
  // creating (see resetMemberPicker/applyMemberPick below).
  document.getElementById('newUserMemberPickRow').style.display = 'none';
  document.getElementById('newUserNameRow').style.display = '';
  document.getElementById('editUserAccessGroup').style.display = '';
  document.getElementById('editUserExpensesAccess').checked = !!user.access.expenses;
  document.getElementById('addUserError').textContent = '';
  document.getElementById('addUserModal').style.display = 'flex';
  document.getElementById('newUserName').focus();
};

// ── Member picker (Add user only) — same members list Bar Tabs POS uses ────────────────────

let _memberDirectory = null; // null = not loaded yet; [] is a valid "loaded, empty" state

async function loadMemberDirectory() {
  if (_memberDirectory) { renderMemberPickerOptions(); return; }
  try {
    const snap = await db.collection('showdrinks_tabMembers').orderBy('name').get();
    _memberDirectory = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderMemberPickerOptions();
  } catch (err) {
    showToast('Could not load members: ' + err.message, 'error');
  }
}

function renderMemberPickerOptions() {
  const sel = document.getElementById('newUserMemberSelect');
  const cur = sel.value;
  sel.innerHTML = '<option value="">— choose —</option>' +
    (_memberDirectory || []).map(m =>
      `<option value="${m.id}">${escapeHtml(m.name)}${m.email ? ` (${escapeHtml(m.email)})` : ''}</option>`).join('');
  sel.value = cur;
}

function resetMemberPicker() {
  document.getElementById('newUserMemberPickRow').style.display = '';
  document.getElementById('newUserNameRow').style.display = 'none';
  document.getElementById('newUserEmailRow').style.display = 'none';
  document.getElementById('newUserMemberSelect').value = '';
}

document.getElementById('newUserMemberSelect').addEventListener('change', () => {
  const member = (_memberDirectory || []).find(m => m.id === document.getElementById('newUserMemberSelect').value);
  if (!member) return;
  document.getElementById('newUserName').value = member.name || '';
  document.getElementById('newUserEmail').value = member.email || '';
});

document.getElementById('newUserManualEntryLink').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('newUserMemberPickRow').style.display = 'none';
  document.getElementById('newUserNameRow').style.display = '';
  document.getElementById('newUserEmailRow').style.display = '';
  document.getElementById('newUserName').value = '';
  document.getElementById('newUserEmail').value = '';
  document.getElementById('newUserName').focus();
});

window.closeAddExpensesUserModal = function() {
  document.getElementById('addUserModal').style.display = 'none';
  _editingExpensesUserId = null;
};

document.getElementById('addUserForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('addUserError');
  const btn = document.getElementById('addUserBtn');
  errorEl.textContent = '';
  const name = document.getElementById('newUserName').value.trim();
  if (!name) { errorEl.textContent = 'Enter a name.'; return; }

  btn.disabled = true;
  try {
    if (_editingExpensesUserId) {
      const value = document.getElementById('editUserExpensesAccess').checked;
      await functionsRegion.httpsCallable('setExpensesUserAccess')({ uid: _editingExpensesUserId, value, name });
      closeAddExpensesUserModal();
      showToast('Updated', 'success');
    } else {
      const email = document.getElementById('newUserEmail').value.trim();
      const password = document.getElementById('newUserPassword').value.trim();
      if (!email) { errorEl.textContent = 'Enter an email.'; btn.disabled = false; return; }
      if (!password || password.length < 6) { errorEl.textContent = 'Enter a temporary password (6+ characters).'; btn.disabled = false; return; }
      await functionsRegion.httpsCallable('createExpensesUser')({ name, email, password });
      closeAddExpensesUserModal();
      showToast(`Account created for ${name} — pass on the temporary password`, 'success');
    }
    await loadExpensesUsers();
  } catch (err) {
    errorEl.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('addUserModal').addEventListener('click', (e) => {
  if (e.target.id === 'addUserModal') closeAddExpensesUserModal();
});

// All users with any expenses-related access (listExpensesUsers — expensesAdmin-scoped, returns
// only what this screen needs). The "Expenses access" toggle here calls setExpensesUserAccess,
// which can only ever touch that one flag — granting Expenses admin (or any other app) stays a
// portal-only action, so it isn't offered here even as a toggle.
let expensesUsers = [];

async function loadExpensesUsers() {
  try {
    const result = await functionsRegion.httpsCallable('listExpensesUsers')();
    expensesUsers = result.data.users || [];
  } catch (err) {
    showToast(err.message, 'error');
    return;
  }
  renderExpensesUserList();
}

function renderExpensesUserList() {
  const search = document.getElementById('expensesUserSearchInput').value.trim().toLowerCase();
  const rows = expensesUsers.filter(u => !search || u.name?.toLowerCase().includes(search) || u.email?.toLowerCase().includes(search));
  document.getElementById('expensesUserList').innerHTML = rows.map(u => `
    <div class="item-row" style="flex-wrap:wrap">
      <div style="flex:1;min-width:180px">
        <div class="item-name">${escapeHtml(u.name)}</div>
        <div class="item-sub">${escapeHtml(u.email)}${u.access.expensesAdmin ? ' · Expenses admin' : ''}</div>
      </div>
      <div class="item-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-view-user-expenses="${escapeHtml(u.email)}">View expenses</button>
        <button type="button" class="icon-btn" data-edit-expenses-user="${u.id}" title="Edit" aria-label="Edit">${ICON_EDIT}</button>
      </div>
    </div>
  `).join('') || '<p class="empty-state">No users yet.</p>';
}
document.getElementById('expensesUserSearchInput').addEventListener('input', renderExpensesUserList);

document.getElementById('expensesUserList').addEventListener('click', (e) => {
  const email = e.target.getAttribute('data-view-user-expenses');
  if (email) { openUserExpenses(email); return; }
  const editBtn = e.target.closest('[data-edit-expenses-user]'); // icon-btn's <svg> is the actual click target
  if (editBtn) openEditExpensesUserModal(editBtn.getAttribute('data-edit-expenses-user'));
});

// Jumps to the Expenses tab pre-filtered to just this person (every status, not just Unpaid,
// same reasoning as openShowExpenses above). filterUser is keyed by email (see renderUserFilter),
// which is always unique unlike name, so that's what's set here.
function openUserExpenses(email) {
  document.getElementById('filterShow').value = '';
  document.getElementById('filterUser').value = email;
  document.getElementById('filterUnpaidCheck').checked = true;
  document.getElementById('filterPaidCheck').checked = true;
  renderExpenseList();
  activateTab('dashboard');
}

// ── Service worker update banner ────────────────────────────────────────

function initServiceWorker() {
  // Still registered — needed for offline support and for the page to qualify as an
  // installable PWA — but its own install/update lifecycle no longer decides whether the
  // banner shows (see checkForUpdate). That lifecycle runs on its own schedule, separate from
  // the page's: index.html/app.js/version.js are always fetched fresh over the network
  // regardless of service worker state (network-first, both with and without one active), so
  // the version actually on screen can easily be newer than whatever the service worker has
  // gotten around to installing — showing "a new version is available" while the header
  // already reads the latest version, confusingly. Comparing the real version number instead
  // ties the banner to the same thing you can see on screen, not a second, looser proxy for it.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => console.warn('SW failed', e));
  }

  checkForUpdate();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate();
  });
}

async function checkForUpdate() {
  if (typeof APP_VERSION === 'undefined') return;
  try {
    const res = await fetch('../shared/version.js?_=' + Date.now(), { cache: 'no-store' });
    const latest = (await res.text()).match(/APP_VERSION\s*=\s*'([^']+)'/)?.[1];
    if (latest && latest !== APP_VERSION) showUpdateBanner();
  } catch (err) {
    // Offline or the request failed — nothing meaningful to report either way.
  }
}

let updateBtnWired = false;

function showUpdateBanner() {
  const banner = document.getElementById('updateBanner');
  if (!banner) return;
  banner.classList.add('visible');
  if (updateBtnWired) return; // updatefound can fire more than once; only wire the click once
  updateBtnWired = true;
  document.getElementById('updateBtn').addEventListener('click', async () => {
    banner.querySelector('span').textContent = 'Updating…';
    // Previously tried the "proper" skipWaiting/clients.claim()/controllerchange handoff —
    // that's now caused two separate bugs (a stale worker reference; then this button
    // reappearing in a loop even against a version held steady) and there's no way to step
    // through the browser's own service worker lifecycle to find a third. This is simpler and
    // leaves no lifecycle state to get stuck in: drop the service worker and its caches
    // entirely, then reload — the reload re-registers a fresh one from whatever's actually live.
    try {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map(r => r.unregister()));
      const cacheNames = await caches.keys();
      await Promise.all(cacheNames.map(name => caches.delete(name)));
    } catch (err) {
      console.error(err);
    }
    // Once the service worker's gone, THIS reload is no longer covered by its own
    // cache-bypassing fetch strategy — it's a plain browser request, and GitHub Pages serves
    // this page with Cache-Control: max-age=600, so a plain reload() could still hand back
    // whatever the browser's own HTTP cache has sitting around. A cache-busting query string
    // forces a genuinely fresh request.
    window.location.href = window.location.pathname + '?v=' + Date.now();
  });
}

initServiceWorker();
