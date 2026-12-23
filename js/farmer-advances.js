// Farmer Advance (অগ্রিম) overview: which farmers hold how much advance
import { initLayout, getCurrentProfile } from './layout.js';
import { getAdvanceOverview, addFarmerAdvanceEntry } from './services/advance-service.js';
import { getFarmersForDropdown } from './services/purchase-service.js';
import { makeSearchable } from './components/searchable-select.js';
import { todayLocal } from './utils/date-format.js';

await initLayout('farmers');

const fmt = (num) => new Intl.NumberFormat('en-BD', { maximumFractionDigits: 2 }).format(num || 0);
// Escapes user-typed text before it is placed inside innerHTML
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation';
    toast.innerHTML = `<i class="fa-solid ${icon}"></i><span>${esc(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

const tableBody = document.getElementById('advanceTableBody');
const tableFoot = document.getElementById('advanceTableFoot');
const searchInput = document.getElementById('searchInput');
const filterSelect = document.getElementById('filterSelect');

let allRows = [];

async function loadOverview() {
    try {
        allRows = await getAdvanceOverview();
        renderSummary(allRows);
        renderTable();
    } catch (err) {
        showToast('Failed to load advance data: ' + err.message, 'error');
        tableBody.innerHTML = `<tr><td colspan="5" class="table-empty">Could not load data.</td></tr>`;
    }
}

// Summary always covers ALL farmers, whatever the search / filter shows below
function renderSummary(rows) {
    const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
    const holding = rows.filter(r => r.balance > 0).length;

    document.getElementById('summaryCards').innerHTML = `
        <div class="balance-card">
            <div class="balance-card-label">Advance Balance</div>
            <div class="balance-card-value" style="color:var(--color-warning);">৳${fmt(sum('balance'))}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Farmers Holding Advance</div>
            <div class="balance-card-value">${holding}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Total Given</div>
            <div class="balance-card-value">৳${fmt(sum('total_given'))}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Returned</div>
            <div class="balance-card-value">৳${fmt(sum('total_refunded'))}</div>
        </div>
        <div class="balance-card">
            <div class="balance-card-label">Adjusted in Purchases</div>
            <div class="balance-card-value">৳${fmt(sum('total_adjusted'))}</div>
        </div>
    `;
}

function renderTable() {
    const term = searchInput.value.trim().toLowerCase();
    const onlyOutstanding = filterSelect.value === 'outstanding';

    const rows = allRows.filter(r => {
        if (onlyOutstanding && r.balance <= 0) return false;
        if (!term) return true;
        return [r.name, r.village, r.phone].some(v => String(v || '').toLowerCase().includes(term));
    });

    if (!rows.length) {
        tableBody.innerHTML = `
            <tr><td colspan="5" class="table-empty">
                <i class="fa-solid fa-inbox"></i>
                <div>${allRows.length ? 'কোনো কৃষক পাওয়া যায়নি।' : 'এখনো কোনো কৃষককে অগ্রিম দেওয়া হয়নি।'}</div>
            </td></tr>`;
        tableFoot.innerHTML = '';
        return;
    }

    tableBody.innerHTML = rows.map(r => `
        <tr class="adv-row" data-id="${esc(r.farmer_id)}">
            <td>
                <div class="adv-name">${esc(r.name)}</div>
                <div class="adv-sub">${esc([r.village, r.phone].filter(Boolean).join(' • ') || '-')}</div>
            </td>
            <td>৳${fmt(r.total_given)}</td>
            <td>৳${fmt(r.total_refunded)}</td>
            <td>৳${fmt(r.total_adjusted)}</td>
            <td class="adv-balance ${r.balance > 0 ? 'has-advance' : ''}">৳${fmt(r.balance)}</td>
        </tr>
    `).join('');

    const sum = (key) => rows.reduce((s, r) => s + r[key], 0);
    tableFoot.innerHTML = `
        <tr class="adv-tfoot">
            <td>মোট (${rows.length} জন)</td>
            <td>৳${fmt(sum('total_given'))}</td>
            <td>৳${fmt(sum('total_refunded'))}</td>
            <td>৳${fmt(sum('total_adjusted'))}</td>
            <td>৳${fmt(sum('balance'))}</td>
        </tr>`;

    // Tap a row -> that farmer's profile (full advance ledger)
    tableBody.querySelectorAll('.adv-row').forEach(tr => {
        tr.addEventListener('click', () => {
            window.location.href = `farmer-profile.html?id=${encodeURIComponent(tr.dataset.id)}`;
        });
    });
}

searchInput.addEventListener('input', renderTable);
filterSelect.addEventListener('change', renderTable);

// ====================================================================
// GIVE ADVANCE (pick a farmer here - no need to open the profile first)
// ====================================================================
const advanceModal = document.getElementById('advanceModal');
const advanceForm = document.getElementById('advanceForm');
const farmerSelect = document.getElementById('advFarmer');
let farmerWidget = null;

// Viewers can't add entries - hide the button for them
if (getCurrentProfile()?.role === 'viewer') {
    document.getElementById('giveAdvanceBtn').style.display = 'none';
}

async function loadFarmerOptions() {
    try {
        const farmers = await getFarmersForDropdown();
        farmerSelect.innerHTML = '<option value="">Select farmer</option>' +
            farmers.map(f => `<option value="${esc(f.id)}">${esc(f.name)}${f.village ? ' - ' + esc(f.village) : ''}</option>`).join('');

        if (!farmerWidget) {
            farmerWidget = makeSearchable('advFarmer', { placeholder: 'Search farmer...' });
        } else {
            farmerWidget.refresh();
        }
    } catch (err) {
        farmerSelect.innerHTML = '<option value="">Could not load farmers</option>';
        showToast('Failed to load farmers: ' + err.message, 'error');
    }
}

// Shows how much advance the chosen farmer already holds
farmerSelect.addEventListener('change', () => {
    const box = document.getElementById('advFarmerBalance');
    const id = farmerSelect.value;
    if (!id) {
        box.style.display = 'none';
        return;
    }
    const row = allRows.find(r => r.farmer_id === id);
    box.textContent = `এই কৃষকের বর্তমান অগ্রিম বাকি: ৳${fmt(row ? row.balance : 0)}`;
    box.style.display = 'block';
});

function openAdvanceModal() {
    advanceForm.reset();
    farmerWidget?.refresh();
    document.getElementById('advFarmerBalance').style.display = 'none';
    document.getElementById('advDate').value = todayLocal();
    advanceModal.classList.add('open');
}

function closeAdvanceModal() {
    advanceModal.classList.remove('open');
}

document.getElementById('giveAdvanceBtn').addEventListener('click', openAdvanceModal);
document.getElementById('advanceModalClose').addEventListener('click', closeAdvanceModal);
document.getElementById('advanceCancelBtn').addEventListener('click', closeAdvanceModal);

advanceForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const farmerId = farmerSelect.value;
    const amount = Math.round((parseFloat(document.getElementById('advAmount').value) || 0) * 100) / 100;
    const entryDate = document.getElementById('advDate').value;
    const paymentMethod = document.getElementById('advMethod').value;
    const remarks = document.getElementById('advRemarks').value.trim();

    if (!farmerId) {
        showToast('Please select a farmer.', 'error');
        return;
    }
    if (!amount || amount <= 0) {
        showToast('Enter a valid amount.', 'error');
        return;
    }
    if (!entryDate) {
        showToast('Select a date.', 'error');
        return;
    }

    const submitBtn = document.getElementById('advanceSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> Saving...';

    try {
        await addFarmerAdvanceEntry(
            { farmerId, entryType: 'given', amount, entryDate, paymentMethod, remarks },
            getCurrentProfile()?.id
        );
        showToast('Advance recorded.');
        closeAdvanceModal();
        loadOverview();
    } catch (err) {
        showToast('Failed to save: ' + err.message, 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Save Advance';
    }
});

loadFarmerOptions();
loadOverview();
