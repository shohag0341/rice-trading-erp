import { initLayout } from './layout.js';



import {
    getFarmerById, getFarmerPurchaseHistory, getFarmerTotals, recordFarmerPayment,
    getFarmerPaymentsList, deleteFarmerPayment
} from './services/farmer-service.js';
import { confirmAction } from './components/confirm-modal.js';
import { formatDate, todayLocal } from './utils/date-format.js';
import {
    getFarmerAdvanceSummary, getFarmerAdvanceLedger,
    addFarmerAdvanceEntry, deleteFarmerAdvanceEntry
} from './services/advance-service.js';


import { getCurrentProfile } from './layout.js';
import { installPrintHeader } from './components/print-header.js';

await initLayout('farmers');

// Get farmer ID from URL query string
const urlParams = new URLSearchParams(window.location.search);
const farmerId = urlParams.get('id');

if (!farmerId) {
    window.location.href = 'farmers.html';
}

let currentFarmer = null; // filled when the profile loads (used for the printed heading)

const fmt = (num) => new Intl.NumberFormat('en-BD', { maximumFractionDigits: 2 }).format(num || 0);
// Maund quantities show up to 3 decimals (1 KG = 0.025 Maund, so 3 decimals is always exact: 445 KG = 11.125 Maund)
const fmtMaund = (num) => new Intl.NumberFormat('en-BD', { maximumFractionDigits: 3 }).format(num || 0);

function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';
    toast.innerHTML = `<i class="fa-solid ${icon}"></i><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

// ---------- Printing: the farmer's statement (খাতা) with business heading ----------
const printer = installPrintHeader(() => {
    const f = currentFarmer || {};
    return {
        title: 'Farmer Statement — কৃষকের হিসাব',
        lines: [`কৃষক: ${f.name || '-'}`, `গ্রাম: ${f.village || '-'}`, ...(f.phone ? [`ফোন: ${f.phone}`] : [])],
        fileName: `Farmer Statement - ${f.name || 'farmer'}`
    };
}, { signatures: ['প্রস্তুতকারী', 'কৃষকের স্বাক্ষর', 'মালিক'] });

document.getElementById('printBtn')?.addEventListener('click', () => printer.print());
document.getElementById('pdfBtn')?.addEventListener('click', () => printer.print({ pdfHint: true }));

// Escapes user-typed text before it is placed inside innerHTML
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function getInitials(name) {
    return name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase();
}

let purchaseHistory = [];



async function loadProfile() {
    try {
        const [farmer, totals, history, payments] = await Promise.all([
            getFarmerById(farmerId),
            getFarmerTotals(farmerId),
            getFarmerPurchaseHistory(farmerId),
            getFarmerPaymentsList(farmerId)
        ]);

        purchaseHistory = history;
        currentFarmer = farmer;
        renderHeader(farmer);
        renderBalanceCards(totals);
        renderPurchaseHistory(history);
        renderRecentPayments(payments);
    } catch (err) {
        showToast('Failed to load farmer profile: ' + err.message, 'error');
    }

    // Loaded separately so a problem here never blocks the rest of the profile
    loadAdvance();
}


function renderHeader(farmer) {
    document.getElementById('profileHeader').innerHTML = `
        <div class="profile-avatar-lg">${getInitials(farmer.name)}</div>
        <div class="profile-info">
            <div class="profile-name">${farmer.name}</div>
            <div class="profile-meta">
                <span><i class="fa-solid fa-phone"></i> ${farmer.phone || 'No phone'}</span>
                <span><i class="fa-solid fa-location-dot"></i> ${farmer.village || '-'}${farmer.union_name ? ', ' + farmer.union_name : ''}</span>
                <span><i class="fa-solid fa-id-card"></i> ${farmer.nid || 'No NID'}</span>
            </div>
        </div>
    `;
}

function renderBalanceCards(totals) {
    document.getElementById('balanceCards').innerHTML = `
        <div class="balance-card">
            <div class="balance-card-label">Total Purchased</div>
            <div class="balance-card-value">৳${fmt(totals.total_purchased)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Total Paid</div>
            <div class="balance-card-value" style="color:var(--color-accent);">৳${fmt(totals.total_paid)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Outstanding Due</div>
            <div class="balance-card-value" style="color:${totals.outstanding_balance > 0 ? 'var(--color-danger)' : 'var(--color-accent)'};">৳${fmt(totals.outstanding_balance)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Total Purchases</div>
            <div class="balance-card-value">${totals.transaction_count}</div>
        </div>
    `;
}

function renderPurchaseHistory(history) {
    const container = document.getElementById('purchaseHistoryTable');

    if (!history.length) {
        container.innerHTML = `<div class="table-empty"><i class="fa-solid fa-inbox"></i><div>No purchase history yet.</div></div>`;
        return;
    }

    container.innerHTML = `
        <div class="data-table-wrapper">
            <table>
                <thead>
                    <tr><th>Invoice</th><th>Date</th><th>Variety</th><th>Quantity</th><th>Price/Md</th><th>Amount</th><th>Paid</th><th>Due</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                    ${history.map(p => {
                        const due = Number(p.gross_amount) - Number(p.amount_paid);
                        return `
                        <tr>
                            <td><span class="invoice-badge">${p.invoice_no}</span></td>
                            <td>${formatDate(p.purchase_date)}</td>
                            <td>${p.paddy_varieties?.name || '-'}</td>
                            <td>${fmtMaund(p.maund)} Md</td>
                            <td>৳${fmt(p.price_per_maund)}</td>
                            <td>৳${fmt(p.gross_amount)}</td>
                            <td>৳${fmt(p.amount_paid)}</td>
                            <td style="color:${due > 0 ? 'var(--color-danger)' : 'var(--text-secondary)'};">৳${fmt(due)}</td>
                            <td><span class="badge ${p.payment_status === 'paid' ? 'payment-badge-paid' : p.payment_status === 'partial' ? 'payment-badge-partial' : 'payment-badge-due'}">${p.payment_status}</span></td>
                            <td>
                                ${due > 0 ? `<button class="btn-secondary pay-btn" data-id="${p.id}" data-due="${due}" style="padding:6px 12px; font-size:12px;">Pay</button>` : '-'}
                            </td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;

    document.querySelectorAll('.pay-btn').forEach(btn => {
        btn.addEventListener('click', () => openPaymentModal(btn.dataset.id, btn.dataset.due));
    });
}



function renderRecentPayments(payments) {
    const container = document.getElementById('recentPaymentsTable');

    if (!payments.length) {
        container.innerHTML = `<div class="table-empty"><i class="fa-solid fa-inbox"></i><div>No payments recorded yet.</div></div>`;
        return;
    }

    container.innerHTML = `
        <div class="data-table-wrapper">
            <table>
                <thead><tr><th>Date</th><th>Invoice</th><th>Amount</th><th>Method</th><th>Action</th></tr></thead>
                <tbody>
                    ${payments.map(p => `
                        <tr>
                            <td>${formatDate(p.payment_date)}</td>
                            <td><span class="invoice-badge">${p.purchases?.invoice_no || '-'}</span></td>
                            <td>৳${fmt(p.amount)}</td>
                            <td>${p.payment_method}</td>
                            <td>
                                <button class="icon-btn delete delete-payment-btn" data-id="${p.id}" data-purchase-id="${p.purchase_id}" data-amount="${p.amount}" title="Delete this payment">
                                    <i class="fa-solid fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;

    document.querySelectorAll('.delete-payment-btn').forEach(btn => {
        btn.addEventListener('click', () => handleDeletePayment(btn.dataset.id, btn.dataset.purchaseId, btn.dataset.amount));
    });
}

async function handleDeletePayment(paymentId, purchaseId, amount) {
    const confirmed = await confirmAction({
        title: 'Delete Payment?',
        message: `Delete this payment of ৳${fmt(amount)}? The purchase's due amount will increase back.`,
        confirmText: 'Delete'
    });
    if (!confirmed) return;

    try {
        await deleteFarmerPayment(paymentId, purchaseId, amount);
        showToast('Payment deleted and due restored.');
        loadProfile();
    } catch (err) {
        showToast('Delete failed: ' + err.message, 'error');
    }
}

// ---------- Payment Modal ----------
const paymentModal = document.getElementById('paymentModal');
let payingPurchaseId = null;

function openPaymentModal(purchaseId, due) {
    payingPurchaseId = purchaseId;
    document.getElementById('paymentDueAmount').textContent = `৳${fmt(due)}`;
    document.getElementById('paymentAmount').value = due;
    document.getElementById('paymentAmount').max = due;
    paymentModal.classList.add('open');
}

document.getElementById('paymentModalClose').addEventListener('click', () => paymentModal.classList.remove('open'));
document.getElementById('paymentCancelBtn').addEventListener('click', () => paymentModal.classList.remove('open'));

document.getElementById('paymentForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const amount = parseFloat(document.getElementById('paymentAmount').value);
    const method = document.getElementById('paymentMethodSelect').value;

    if (!amount || amount <= 0) {
        showToast('Enter a valid payment amount.', 'error');
        return;
    }

    const submitBtn = document.getElementById('paymentSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> Processing...';

    try {
        const profile = getCurrentProfile();
        await recordFarmerPayment(payingPurchaseId, farmerId, amount, method, profile?.id);
        showToast('Payment recorded successfully.');
        paymentModal.classList.remove('open');
        loadProfile();
    } catch (err) {
        showToast('Payment failed: ' + err.message, 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.innerHTML = 'Record Payment';
    }
});

// ====================================================================
// ADVANCE (অগ্রিম) LEDGER
// ====================================================================
const methodLabel = { cash: 'Cash', bank: 'Bank', mobile_banking: 'Mobile Banking' };
let advanceSummary = { total_given: 0, total_refunded: 0, total_adjusted: 0, balance: 0 };

async function loadAdvance() {
    try {
        const [summary, ledger] = await Promise.all([
            getFarmerAdvanceSummary(farmerId),
            getFarmerAdvanceLedger(farmerId)
        ]);
        advanceSummary = summary;
        renderAdvanceCards(summary);
        renderAdvanceLedger(ledger);
    } catch (err) {
        document.getElementById('advanceLedgerTable').innerHTML =
            `<div class="table-empty"><i class="fa-solid fa-triangle-exclamation"></i><div>Could not load advance data.</div></div>`;
        showToast('Failed to load advance: ' + err.message, 'error');
    }
}

function renderAdvanceCards(s) {
    document.getElementById('advanceCards').innerHTML = `
        <div class="balance-card">
            <div class="balance-card-label">Advance Balance</div>
            <div class="balance-card-value" style="color:${s.balance > 0 ? 'var(--color-warning)' : 'var(--text-primary)'};">৳${fmt(s.balance)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Total Given</div>
            <div class="balance-card-value">৳${fmt(s.total_given)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Returned</div>
            <div class="balance-card-value">৳${fmt(s.total_refunded)}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Adjusted in Purchases</div>
            <div class="balance-card-value">৳${fmt(s.total_adjusted)}</div>
        </div>
    `;
}

const ledgerKind = {
    given:    { label: 'অগ্রিম দেওয়া',      style: 'background:rgba(249,115,22,0.12); color:var(--color-warning);' },
    refund:   { label: 'অগ্রিম ফেরত',       style: 'background:rgba(22,163,74,0.12); color:var(--color-accent);' },
    adjusted: { label: 'ধানের দামে কাটা',   style: 'background:rgba(37,99,235,0.10); color:var(--color-primary);' }
};

function renderAdvanceLedger(rows) {
    const container = document.getElementById('advanceLedgerTable');

    if (!rows.length) {
        container.innerHTML = `<div class="table-empty"><i class="fa-solid fa-inbox"></i><div>No advance recorded yet.</div></div>`;
        return;
    }

    const role = getCurrentProfile()?.role;
    const canDelete = role === 'admin' || role === 'manager';

    container.innerHTML = `
        <div class="data-table-wrapper">
            <table>
                <thead><tr><th>Date</th><th>Type</th><th>Details</th><th>Amount</th><th>Balance</th><th></th></tr></thead>
                <tbody>
                    ${rows.map(r => {
                        const k = ledgerKind[r.kind];
                        const details = r.kind === 'adjusted'
                            ? `Purchase <span class="invoice-badge">${esc(r.invoice_no)}</span>`
                            : `${esc(methodLabel[r.payment_method] || r.payment_method || '')}${r.remarks ? ' - ' + esc(r.remarks) : ''}`;
                        const canDeleteRow = canDelete && r.kind !== 'adjusted';
                        return `
                        <tr>
                            <td>${formatDate(r.date)}</td>
                            <td><span class="badge" style="${k.style}">${k.label}</span></td>
                            <td>${details}</td>
                            <td style="font-weight:700;">${r.signed >= 0 ? '+' : '-'}৳${fmt(r.amount)}</td>
                            <td>৳${fmt(r.balance)}</td>
                            <td>
                                ${canDeleteRow ? `<button class="icon-btn delete delete-advance-btn" data-id="${r.id}" data-amount="${r.amount}" title="Delete this entry"><i class="fa-solid fa-trash"></i></button>` : ''}
                            </td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        </div>
    `;

    document.querySelectorAll('.delete-advance-btn').forEach(btn => {
        btn.addEventListener('click', () => handleDeleteAdvance(btn.dataset.id, btn.dataset.amount));
    });
}

async function handleDeleteAdvance(entryId, amount) {
    const confirmed = await confirmAction({
        title: 'Delete Advance Entry?',
        message: `Delete this advance entry of ৳${fmt(amount)}? The cash balance and the farmer's advance balance will be recalculated.`,
        confirmText: 'Delete'
    });
    if (!confirmed) return;

    try {
        await deleteFarmerAdvanceEntry(entryId);
        showToast('Advance entry deleted.');
        loadAdvance();
    } catch (err) {
        showToast('Delete failed: ' + err.message, 'error');
    }
}

// ---------- Advance modal (one form, two modes) ----------
const advanceModal = document.getElementById('advanceModal');
let advanceMode = 'given'; // 'given' | 'refund'

function openAdvanceModal(mode) {
    if (mode === 'refund' && advanceSummary.balance <= 0) {
        showToast('এই কৃষকের কাছে ফেরত নেওয়ার মতো কোনো অগ্রিম বাকি নেই।', 'error');
        return;
    }

    advanceMode = mode;
    document.getElementById('advanceModalTitle').textContent = mode === 'given' ? 'অগ্রিম দিন' : 'অগ্রিম ফেরত নিন';
    document.getElementById('advanceSubmitBtn').textContent = mode === 'given' ? 'Save Advance' : 'Save Refund';
    document.getElementById('advanceCurrentBalance').textContent = `৳${fmt(advanceSummary.balance)}`;

    const amountInput = document.getElementById('advanceAmount');
    amountInput.value = '';
    amountInput.max = mode === 'refund' ? advanceSummary.balance : '';
    document.getElementById('advanceDate').value = todayLocal();
    document.getElementById('advanceMethod').value = 'cash';
    document.getElementById('advanceRemarks').value = '';

    advanceModal.classList.add('open');
}

function closeAdvanceModal() {
    advanceModal.classList.remove('open');
}

document.getElementById('giveAdvanceBtn').addEventListener('click', () => openAdvanceModal('given'));
document.getElementById('refundAdvanceBtn').addEventListener('click', () => openAdvanceModal('refund'));
document.getElementById('advanceModalClose').addEventListener('click', closeAdvanceModal);
document.getElementById('advanceCancelBtn').addEventListener('click', closeAdvanceModal);

document.getElementById('advanceForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const amount = Math.round((parseFloat(document.getElementById('advanceAmount').value) || 0) * 100) / 100;
    const entryDate = document.getElementById('advanceDate').value;
    const paymentMethod = document.getElementById('advanceMethod').value;
    const remarks = document.getElementById('advanceRemarks').value.trim();

    if (!amount || amount <= 0) {
        showToast('Enter a valid amount.', 'error');
        return;
    }
    if (!entryDate) {
        showToast('Select a date.', 'error');
        return;
    }
    if (advanceMode === 'refund' && amount > advanceSummary.balance + 0.005) {
        showToast(`ফেরত অগ্রিম বাকির চেয়ে বেশি হতে পারে না (বাকি: ৳${fmt(advanceSummary.balance)})।`, 'error');
        return;
    }

    const submitBtn = document.getElementById('advanceSubmitBtn');
    const originalLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> Saving...';

    try {
        const profile = getCurrentProfile();
        await addFarmerAdvanceEntry(
            { farmerId, entryType: advanceMode, amount, entryDate, paymentMethod, remarks },
            profile?.id
        );
        showToast(advanceMode === 'given' ? 'Advance recorded.' : 'Advance refund recorded.');
        closeAdvanceModal();
        loadAdvance();
    } catch (err) {
        showToast('Failed to save: ' + err.message, 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = originalLabel;
    }
});

loadProfile();
