// Smart Query page: pick a ready-made business question, get the answer instantly.
import { initLayout } from './layout.js';
import {
    PERIODS, periodRange,
    queryPurchasesTotal, querySalesTotal, queryVarietyStock, queryFarmerPurchases,
    queryExpenses, queryCapitalPosition, queryInvoiceProfit, queryBestVariety, queryDues, queryAdvances,
    queryStockAge, queryOldStock, queryMonthCompare
} from './services/smart-query-service.js';
import { getAllPaddyVarietiesIncludingInactive, getFarmersForDropdown } from './services/purchase-service.js';
import { makeSearchable } from './components/searchable-select.js';
import { formatDate } from './utils/date-format.js';
import { installPrintHeader } from './components/print-header.js';

await initLayout('smart-query');

const fmt = (num) => new Intl.NumberFormat('en-BD', { maximumFractionDigits: 2 }).format(num || 0);
const fmtMaund = (num) => new Intl.NumberFormat('en-BD', { maximumFractionDigits: 3 }).format(num || 0);
// Escapes database text before it is placed inside innerHTML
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

const periodLabel = (key) => PERIODS.find(p => p.key === key)?.label || '';

// ====================================================================
// The questions. To add a new one later: add an entry here + a function in the service.
//   params: which choices the question needs ('period' | 'variety' | 'farmer')
// ====================================================================
const QUERIES = [
    {
        id: 'purchases', group: 'ক্রয়', icon: 'fa-cart-shopping',
        title: 'আজকের মোট কেনাকাটা', hint: 'কত মণ কেনা হলো, মূল্য কত, জাতভিত্তিক ভাগ',
        keywords: 'ক্রয় কেনা কেনাকাটা purchase buy আজ today মণ জাত',
        params: ['period'], defaults: { period: 'today' },
        heading: (v) => `মোট কেনাকাটা — ${periodLabel(v.period)}`,
        run: (v) => queryPurchasesTotal(periodRange(v.period))
    },
    {
        id: 'farmers', group: 'ক্রয়', icon: 'fa-user-tie',
        title: 'কৃষকভিত্তিক ক্রয়', hint: 'কোন কৃষকের কাছ থেকে কত মণ কেনা হলো, কত বাকি',
        keywords: 'কৃষক farmer ক্রয় কেনা বাকি village গ্রাম',
        params: ['period', 'farmer'], defaults: { period: 'month', farmer: '' },
        heading: (v) => `কৃষকভিত্তিক ক্রয় — ${periodLabel(v.period)}`,
        run: (v) => queryFarmerPurchases({ ...periodRange(v.period), farmerId: v.farmer || null })
    },
    {
        id: 'sales', group: 'বিক্রয় ও লাভ', icon: 'fa-money-bill-trend-up',
        title: 'আজকের মোট বিক্রি', hint: 'কত মণ বিক্রি, কত টাকা, কত লাভ',
        keywords: 'বিক্রি বিক্রয় sale sales আজ today লাভ profit',
        params: ['period'], defaults: { period: 'today' },
        heading: (v) => `মোট বিক্রি — ${periodLabel(v.period)}`,
        run: (v) => querySalesTotal(periodRange(v.period))
    },
    {
        id: 'invoice_profit', group: 'বিক্রয় ও লাভ', icon: 'fa-file-invoice-dollar',
        title: 'চালানভিত্তিক লাভ', hint: 'কোন চালানে কত লাভ, কোনটায় সবচেয়ে বেশি আর কম',
        keywords: 'চালান invoice লাভ profit বিক্রি ক্রেতা buyer',
        params: ['period'], defaults: { period: 'month' },
        heading: (v) => `চালানভিত্তিক লাভ — ${periodLabel(v.period)}`,
        run: (v) => queryInvoiceProfit(periodRange(v.period))
    },
    {
        id: 'best_variety', group: 'বিক্রয় ও লাভ', icon: 'fa-trophy',
        title: 'সবচেয়ে লাভজনক জাত', hint: 'কোন জাতে মোট আর প্রতি মণে বেশি লাভ',
        keywords: 'জাত variety লাভজনক profit best সেরা',
        params: ['period'], defaults: { period: 'year' },
        heading: (v) => `সবচেয়ে লাভজনক জাত — ${periodLabel(v.period)}`,
        run: (v) => queryBestVariety(periodRange(v.period))
    },
    {
        id: 'stock', group: 'স্টক', icon: 'fa-boxes-stacked',
        title: 'জাতের স্টক ও মূল্য', hint: 'কোন জাতের কত মণ স্টক আছে আর তার মূল্য কত',
        keywords: 'স্টক stock জাত variety মূল্য value গুদাম warehouse মজুদ',
        params: ['variety'], defaults: { variety: '' },
        heading: () => 'স্টক ও মূল্য',
        run: (v) => queryVarietyStock({ varietyId: v.variety || null })
    },
    {
        id: 'stock_age', group: 'স্টক', icon: 'fa-hourglass-half',
        title: 'স্টকের বয়স', hint: 'কোন জাতের স্টক কত দিনের পুরনো (০–১৫, ১৬–৩০, ৩১–৬০, ৬১+ দিন)',
        keywords: 'স্টক বয়স পুরনো stock age old দিন মজুদ জাত',
        params: ['variety'], defaults: { variety: '' },
        heading: () => 'স্টকের বয়স',
        run: (v) => queryStockAge({ varietyId: v.variety || null })
    },
    {
        id: 'slow_stock', group: 'স্টক', icon: 'fa-box-archive',
        title: 'ধীরে চলা স্টক', hint: 'যে ধান অনেক দিন ধরে গুদামে পড়ে আছে আর তাতে কত টাকা আটকে',
        keywords: 'ধীরে চলা পুরনো স্টক আটকে slow old stock dead মজুদ পড়ে',
        params: ['days'], defaults: { days: '30' },
        heading: (v) => `ধীরে চলা স্টক — ${v.days} দিনের বেশি পুরনো`,
        run: (v) => queryOldStock({ days: v.days })
    },
    {
        id: 'month_compare', group: 'তুলনা', icon: 'fa-chart-line',
        title: 'এই মাস বনাম গত মাস', hint: 'ক্রয়, বিক্রয়, লাভ আর খরচের পাশাপাশি তুলনা',
        keywords: 'তুলনা মাস গত মাস compare month বেশি কম পরিবর্তন',
        params: [], defaults: {},
        heading: () => 'এই মাস বনাম গত মাস',
        run: () => queryMonthCompare()
    },
    {
        id: 'capital', group: 'টাকাপয়সা', icon: 'fa-sack-dollar',
        title: 'বর্তমান মূলধনের অবস্থা', hint: 'নগদ + স্টক + পাওনা + অগ্রিম − দেনা',
        keywords: 'মূলধন capital নগদ cash পুঁজি সম্পদ net worth',
        params: [], defaults: {},
        heading: () => 'বর্তমান মূলধনের অবস্থা',
        run: () => queryCapitalPosition()
    },
    {
        id: 'expenses', group: 'টাকাপয়সা', icon: 'fa-receipt',
        title: 'খরচ (গত ৭ দিন / এক মাস)', hint: 'ক্যাটাগরি অনুযায়ী খরচ আর দৈনিক গড়',
        keywords: 'খরচ expense cost ব্যয় সাত দিন মাস',
        params: ['period'], defaults: { period: 'last7' },
        heading: (v) => `খরচ — ${periodLabel(v.period)}`,
        run: (v) => queryExpenses({ ...periodRange(v.period), periodKey: v.period })
    },
    {
        id: 'advances', group: 'টাকাপয়সা', icon: 'fa-hand-holding-dollar',
        title: 'কৃষককে অগ্রিম দেওয়া টাকার হিসাব', hint: 'কার কাছে কত অগ্রিম বাকি, কত দেওয়া হলো, কত ফেরত এলো',
        keywords: 'অগ্রিম আগাম advance কৃষক farmer দেওয়া ফেরত বাকি টাকা',
        params: ['period', 'farmer'], defaults: { period: 'month', farmer: '' },
        heading: (v) => `কৃষকের অগ্রিম — ${periodLabel(v.period)}`,
        run: (v) => queryAdvances({ ...periodRange(v.period), farmerId: v.farmer || null, periodKey: v.period })
    },
    {
        id: 'dues', group: 'টাকাপয়সা', icon: 'fa-scale-balanced',
        title: 'বকেয়া: কে কত দেবে, কাকে কত দেবো', hint: 'ক্রেতাদের পাওনা আর কৃষকদের দেনা',
        keywords: 'বকেয়া due পাওনা দেনা বাকি buyer farmer ক্রেতা কৃষক',
        params: [], defaults: {},
        heading: () => 'বকেয়া',
        run: () => queryDues()
    }
];

const GROUP_ORDER = ['ক্রয়', 'বিক্রয় ও লাভ', 'স্টক', 'টাকাপয়সা', 'তুলনা'];

// ---------- Question list ----------
const listEl = document.getElementById('sqList');
const searchEl = document.getElementById('sqSearch');
let currentQuery = null;

function renderList() {
    const term = searchEl.value.trim().toLowerCase();
    const matches = QUERIES.filter(q => !term || `${q.title} ${q.hint} ${q.keywords}`.toLowerCase().includes(term));

    if (!matches.length) {
        listEl.innerHTML = `<div class="sq-empty"><i class="fa-solid fa-circle-question"></i><div>কোনো প্রশ্ন মেলেনি। অন্য শব্দে খুঁজে দেখুন।</div></div>`;
        return;
    }

    listEl.innerHTML = GROUP_ORDER.map(group => {
        const items = matches.filter(q => q.group === group);
        if (!items.length) return '';
        return `
            <div class="sq-group-title">${esc(group)}</div>
            <div class="sq-grid">
                ${items.map(q => `
                    <button type="button" class="sq-card ${currentQuery?.id === q.id ? 'active' : ''}" data-id="${q.id}">
                        <span class="sq-icon"><i class="fa-solid ${q.icon}"></i></span>
                        <span>
                            <div class="sq-card-title">${esc(q.title)}</div>
                            <div class="sq-card-hint">${esc(q.hint)}</div>
                        </span>
                    </button>`).join('')}
            </div>`;
    }).join('');

    listEl.querySelectorAll('.sq-card').forEach(btn => {
        btn.addEventListener('click', () => openQuery(btn.dataset.id));
    });
}

searchEl.addEventListener('input', renderList);

// ---------- Dropdown data (loaded once, only when a question needs it) ----------
let varietyCache = null;
let farmerCache = null;

async function getVarieties() {
    if (!varietyCache) varietyCache = await getAllPaddyVarietiesIncludingInactive();
    return varietyCache;
}
async function getFarmers() {
    if (!farmerCache) farmerCache = await getFarmersForDropdown();
    return farmerCache;
}

// ---------- Panel: controls + result ----------
const panelEl = document.getElementById('sqPanel');
const controlsEl = document.getElementById('sqControls');
const resultEl = document.getElementById('sqResult');
let values = {};
let runToken = 0;

async function openQuery(id) {
    currentQuery = QUERIES.find(q => q.id === id);
    values = { ...currentQuery.defaults };

    panelEl.style.display = '';
    document.getElementById('sqPanelTitle').textContent = currentQuery.heading(values);
    await buildControls();
    renderList();
    run();
    panelEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function buildControls() {
    const parts = [];

    for (const p of currentQuery.params) {
        if (p === 'period') {
            parts.push(`
                <div class="sq-control"><label for="sqPeriod">সময়</label>
                    <select id="sqPeriod">${PERIODS.map(x => `<option value="${x.key}" ${values.period === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>
                </div>`);
        } else if (p === 'days') {
            parts.push(`
                <div class="sq-control"><label for="sqDays">কত দিনের বেশি পুরনো</label>
                    <select id="sqDays">${['15', '30', '45', '60', '90'].map(d => `<option value="${d}" ${values.days === d ? 'selected' : ''}>${d} দিন</option>`).join('')}</select>
                </div>`);
        } else if (p === 'variety') {
            let options = '';
            try {
                const varieties = await getVarieties();
                options = varieties.map(v => `<option value="${esc(v.id)}" ${values.variety === v.id ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
            } catch (err) { showToast('জাতের তালিকা আনা যায়নি: ' + err.message, 'error'); }
            parts.push(`
                <div class="sq-control"><label for="sqVariety">জাত</label>
                    <select id="sqVariety"><option value="">সব জাত</option>${options}</select>
                </div>`);
        } else if (p === 'farmer') {
            let options = '';
            try {
                const farmers = await getFarmers();
                options = farmers.map(f => `<option value="${esc(f.id)}" ${values.farmer === f.id ? 'selected' : ''}>${esc(f.name)}${f.village ? ' - ' + esc(f.village) : ''}</option>`).join('');
            } catch (err) { showToast('কৃষকের তালিকা আনা যায়নি: ' + err.message, 'error'); }
            parts.push(`
                <div class="sq-control"><label for="sqFarmer">কৃষক</label>
                    <select id="sqFarmer"><option value="">সব কৃষক</option>${options}</select>
                </div>`);
        }
    }

    controlsEl.innerHTML = parts.join('');
    controlsEl.style.display = parts.length ? '' : 'none';

    const bind = (id, key) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('change', () => {
            values[key] = el.value;
            document.getElementById('sqPanelTitle').textContent = currentQuery.heading(values);
            run();
        });
    };
    bind('sqPeriod', 'period');
    bind('sqDays', 'days');
    bind('sqVariety', 'variety');
    bind('sqFarmer', 'farmer');

    if (document.getElementById('sqFarmer')) makeSearchable('sqFarmer', { placeholder: 'কৃষক খুঁজুন...' });
}

document.getElementById('sqClose').addEventListener('click', () => {
    panelEl.style.display = 'none';
    currentQuery = null;
    runToken++;
    renderList();
});

async function run() {
    const token = ++runToken;
    const rangeEl = document.getElementById('sqPanelRange');

    if (values.period) {
        const r = periodRange(values.period);
        rangeEl.textContent = values.period === 'all' ? 'সব সময়ের হিসাব' : `${formatDate(r.start)} থেকে ${formatDate(r.end)}`;
    } else {
        rangeEl.textContent = 'এই মুহূর্তের হিসাব';
    }

    resultEl.innerHTML = `<div class="sq-empty"><i class="fa-solid fa-spinner fa-spin"></i> হিসাব করা হচ্ছে...</div>`;

    try {
        const res = await currentQuery.run(values);
        if (token !== runToken) return; // a newer choice replaced this one
        resultEl.innerHTML = renderResult(res);
    } catch (err) {
        if (token !== runToken) return;
        resultEl.innerHTML = `<div class="sq-empty"><i class="fa-solid fa-triangle-exclamation"></i><div>উত্তর আনা যায়নি: ${esc(err.message)}</div></div>`;
    }
}

// ---------- Drawing a result ----------
function cell(type, value) {
    if (value && typeof value === 'object' && 'type' in value) return cell(value.type, value.value);
    if (value === null && type === 'percent') return '-';
    if (value === null || value === undefined || value === '') return type === 'text' ? '-' : '';
    switch (type) {
        case 'money': {
            const n = Number(value);
            return n < 0 ? `<span class="neg">-৳${fmt(Math.abs(n))}</span>` : `৳${fmt(n)}`;
        }
        case 'number': return fmt(value);
        case 'maund': return fmtMaund(value);
        case 'int': return String(value);
        case 'percent': return `${Number(value).toFixed(1)}%`;
        case 'date': return formatDate(value);
        default: return esc(value);
    }
}

function renderResult(res) {
    let html = '';

    if (res.summary?.length) {
        html += `<div class="report-summary-grid">${res.summary.map(s => `
            <div class="summary-mini-card">
                <div class="summary-mini-label">${esc(s.label)}</div>
                <div class="summary-mini-value ${s.type === 'text' ? 'sq-text-value' : ''}">${cell(s.type, s.value)}${s.type === 'maund' ? ' Md' : ''}</div>
            </div>`).join('')}</div>`;
    }

    (res.sections || []).forEach(sec => {
        html += `<div class="sq-section-title">${esc(sec.title)}</div>
            <div class="data-table-wrapper"><table>
                <thead><tr>${sec.columns.map(c => `<th>${esc(c.label)}</th>`).join('')}</tr></thead>
                <tbody>${sec.rows.map(r => `<tr>${sec.columns.map(c => `<td>${cell(c.type, r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody>
                ${sec.footer ? `<tfoot><tr class="sq-foot">${sec.columns.map(c => `<td>${cell(c.type, sec.footer[c.key])}</td>`).join('')}</tr></tfoot>` : ''}
            </table></div>`;
    });

    if (!html && res.note) {
        return `<div class="sq-empty"><i class="fa-solid fa-inbox"></i><div>${esc(res.note)}</div></div>`;
    }
    if (res.note) html += `<div class="sq-note"><i class="fa-solid fa-circle-info"></i> ${esc(res.note)}</div>`;
    return html;
}

// ---------- Printing: heading with business name, question, filters and date ----------
const printer = installPrintHeader(() => {
    const title = currentQuery ? currentQuery.heading(values) : 'Smart Query';
    const lines = [];

    if (currentQuery) {
        if (values.period) {
            const r = periodRange(values.period);
            lines.push(values.period === 'all' ? 'সময়: সব সময়'
                : r.start === r.end ? `তারিখ: ${formatDate(r.start)}`
                : `সময়: ${formatDate(r.start)} থেকে ${formatDate(r.end)}`);
        } else {
            lines.push('এই মুহূর্তের হিসাব');
        }
        const pick = (id, label, allText) => {
            const el = document.getElementById(id);
            if (el) lines.push(`${label}: ${el.value ? el.options[el.selectedIndex].text : allText}`);
        };
        pick('sqVariety', 'জাত', 'সব জাত');
        pick('sqFarmer', 'কৃষক', 'সব কৃষক');
        if (values.days) lines.push(`${values.days} দিনের বেশি পুরনো`);
    }
    return { title: `Smart Query — ${title}`, lines, fileName: `Smart Query - ${title}` };
});

document.getElementById('sqPrint')?.addEventListener('click', () => printer.print());
document.getElementById('sqPdf')?.addEventListener('click', () => printer.print({ pdfHint: true }));

// ---------- Start ----------
renderList();

// smart-query.html?q=capital opens that question straight away
const startId = new URLSearchParams(window.location.search).get('q');
if (startId && QUERIES.some(q => q.id === startId)) openQuery(startId);

// ---- end of file ----
