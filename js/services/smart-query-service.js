// Smart Query: ready-made business questions answered from the app's own data.
//
// Every function returns a plain "result" object that the Smart Query page can draw:
//   {
//     summary:  [{ label, value, type }],                       // big number cards
//     sections: [{ title, columns:[{key,label,type}], rows:[], footer? }],
//     note?:    'text shown under the result'
//   }
// Column / summary types: text | int | money | maund | percent | date
//
// Nothing here guesses: every number comes from the same tables and helpers the rest of
// the app already uses (Reports, Dashboard, Analytics), so the answers always agree.
import { supabase } from './supabase-client.js';
import { fetchAllRows } from '../utils/fetch-all.js';
import { toLocalISODate } from '../utils/date-format.js';
import { getPurchaseReport, getSalesReport, getExpenseReport, getCombinedCostReport, buildVarietyReport } from './report-service.js';
import { getInventoryLossesForPeriod, getInventoryGainsForPeriod } from './inventory-service.js';
import { getAverageCostPerMaund } from './sale-service.js';
import { getCashBalance } from './dashboard-service.js';
import { getVarietyBreakdown } from './analytics-service.js';
import { getBusinessSettings } from './settings-service.js';
import { getAdvanceOverview } from './advance-service.js';

const round2 = (n) => Math.round(n * 100) / 100;
const round3 = (n) => Math.round(n * 1000) / 1000;
const empty = (note) => ({ summary: [], sections: [], note });

// Money owed = gross - paid, compared in whole paisa so floating-point dust never shows up as a due.
const dueOf = (gross, paid) => Math.max(0, Math.round(Number(gross || 0) * 100) - Math.round(Number(paid || 0) * 100)) / 100;

// ---------- Periods ----------
export const PERIODS = [
    { key: 'today', label: 'আজ' },
    { key: 'yesterday', label: 'গতকাল' },
    { key: 'last7', label: 'গত ৭ দিন' },
    { key: 'week', label: 'এই সপ্তাহ' },
    { key: 'month', label: 'এই মাস' },
    { key: 'last30', label: 'গত ৩০ দিন' },
    { key: 'lastmonth', label: 'গত মাস' },
    { key: 'year', label: 'এই বছর' },
    { key: 'all', label: 'সব সময়' }
];

// Returns { start, end } as 'YYYY-MM-DD' in the device's LOCAL calendar (Bangladesh time).
export function periodRange(key, now = new Date()) {
    const y = now.getFullYear();
    const m = now.getMonth();
    const day = (offset) => toLocalISODate(new Date(y, m, now.getDate() + offset));

    switch (key) {
        case 'yesterday': return { start: day(-1), end: day(-1) };
        case 'last7': return { start: day(-6), end: day(0) };
        case 'week': return { start: day(-now.getDay()), end: day(0) };   // week starts on Sunday
        case 'month': return { start: toLocalISODate(new Date(y, m, 1)), end: day(0) };
        case 'last30': return { start: day(-29), end: day(0) };
        case 'lastmonth': return { start: toLocalISODate(new Date(y, m - 1, 1)), end: toLocalISODate(new Date(y, m, 0)) };
        case 'year': return { start: toLocalISODate(new Date(y, 0, 1)), end: day(0) };
        case 'all': return { start: '2000-01-01', end: day(0) };
        default: return { start: day(0), end: day(0) };                    // 'today'
    }
}

function daysInRange(start, end) {
    const a = new Date(start + 'T00:00:00');
    const b = new Date(end + 'T00:00:00');
    return Math.round((b - a) / 86400000) + 1;
}

// ====================================================================
// 1) আজকের মোট কেনাকাটা  (any period)
// ====================================================================
export async function queryPurchasesTotal({ start, end }) {
    const rows = await getPurchaseReport(start, end);
    if (!rows.length) return empty('এই সময়ে কোনো ক্রয় নেই।');

    const rep = buildVarietyReport(rows, { dateField: 'purchase_date', netField: 'net_cost', groupBy: 'daily', rangeStart: start, rangeEnd: end });
    const t = rep.totals;

    return {
        summary: [
            { label: 'ক্রয়ের সংখ্যা', value: t.transactions, type: 'int' },
            { label: 'মোট মণ', value: t.maund, type: 'maund' },
            { label: 'ধানের মূল্য', value: t.value, type: 'money' },
            { label: 'নেট খরচ (অতিরিক্ত খরচসহ)', value: t.net, type: 'money' },
            { label: 'গড় দাম / মণ', value: t.avg, type: 'money' }
        ],
        sections: [{
            title: 'জাতভিত্তিক',
            columns: [
                { key: 'name', label: 'জাত', type: 'text' },
                { key: 'maund', label: 'মণ', type: 'maund' },
                { key: 'value', label: 'মূল্য', type: 'money' },
                { key: 'avg', label: 'গড় ৳/মণ', type: 'money' },
                { key: 'share', label: 'ভাগ', type: 'percent' }
            ],
            rows: rep.summary,
            footer: { name: 'মোট', maund: t.maund, value: t.value, avg: t.avg, share: 100 }
        }],
        note: 'মূল্য = ধানের দাম। নেট খরচে ট্রান্সপোর্ট, শ্রমিক, খাবার ইত্যাদি যুক্ত।'
    };
}

// ====================================================================
// 2) আজকের মোট বিক্রি  (any period)
// ====================================================================
export async function querySalesTotal({ start, end }) {
    const [rows, loss, gain] = await Promise.all([
        getSalesReport(start, end),
        getInventoryLossesForPeriod(start, end),
        getInventoryGainsForPeriod(start, end)
    ]);
    if (!rows.length) return empty('এই সময়ে কোনো বিক্রি নেই।');

    const rep = buildVarietyReport(rows, { dateField: 'sale_date', netField: 'net_amount', groupBy: 'daily', rangeStart: start, rangeEnd: end });
    const t = rep.totals;
    const salesProfit = rows.reduce((s, r) => s + Number(r.net_profit || 0), 0);
    const profit = round2(salesProfit - loss + gain);

    return {
        summary: [
            { label: 'বিক্রয়ের সংখ্যা', value: t.transactions, type: 'int' },
            { label: 'মোট মণ', value: t.maund, type: 'maund' },
            { label: 'বিক্রয় মূল্য', value: t.value, type: 'money' },
            { label: 'নেট প্রাপ্য (খরচ-কমিশন বাদে)', value: t.net, type: 'money' },
            { label: 'লাভ (স্টক Loss/Gain সহ)', value: profit, type: 'money' }
        ],
        sections: [{
            title: 'জাতভিত্তিক',
            columns: [
                { key: 'name', label: 'জাত', type: 'text' },
                { key: 'maund', label: 'মণ', type: 'maund' },
                { key: 'value', label: 'মূল্য', type: 'money' },
                { key: 'avg', label: 'গড় ৳/মণ', type: 'money' },
                { key: 'share', label: 'ভাগ', type: 'percent' }
            ],
            rows: rep.summary,
            footer: { name: 'মোট', maund: t.maund, value: t.value, avg: t.avg, share: 100 }
        }],
        note: `লাভ = বিক্রয়ের লাভ ${round2(salesProfit)} − স্টক Loss ${round2(loss)} + স্টক Gain ${round2(gain)} (Dashboard আর Reports-এর মতোই)।`
    };
}

// ====================================================================
// 3) কোনো জাতের স্টক ও মূল্য
// ====================================================================
// Stock rows (per warehouse + variety) with the moving-average cost used everywhere else.
export async function loadStockRows(varietyId = null) {
    const [stockRes, settings] = await Promise.all([
        supabase.from('current_stock').select('*'),
        getBusinessSettings().catch(() => null)
    ]);
    if (stockRes.error) throw stockRes.error;

    const kgPerMaund = Number(settings?.kg_per_maund) || 40;
    const rows = stockRes.data.filter(r =>
        Number(r.current_maund) > 0.0005 && (!varietyId || r.paddy_variety_id === varietyId));

    const costs = await Promise.all(rows.map(r =>
        getAverageCostPerMaund(r.warehouse_id, r.paddy_variety_id, kgPerMaund).catch(() => 0)));

    return rows.map((r, i) => ({
        warehouse_id: r.warehouse_id,
        warehouse: r.warehouse_name,
        variety_id: r.paddy_variety_id,
        variety: r.variety_name,
        maund: Number(r.current_maund),
        kg: Number(r.current_weight_kg),
        avgCost: costs[i],
        value: Number(r.current_maund) * costs[i],
        kgPerMaund
    }));
}

export async function queryVarietyStock({ varietyId }) {
    const rows = await loadStockRows(varietyId || null);
    if (!rows.length) return empty(varietyId ? 'এই জাতের কোনো স্টক নেই।' : 'গুদামে কোনো স্টক নেই।');

    // by variety
    const byVariety = new Map();
    rows.forEach(r => {
        if (!byVariety.has(r.variety_id)) byVariety.set(r.variety_id, { name: r.variety, maund: 0, kg: 0, value: 0 });
        const v = byVariety.get(r.variety_id);
        v.maund += r.maund; v.kg += r.kg; v.value += r.value;
    });
    const varietyRows = [...byVariety.values()]
        .map(v => ({ name: v.name, maund: round3(v.maund), kg: round2(v.kg), avg: v.maund > 0 ? round2(v.value / v.maund) : 0, value: round2(v.value) }))
        .sort((a, b) => b.value - a.value);

    const totalMaund = round3(rows.reduce((s, r) => s + r.maund, 0));
    const totalValue = round2(rows.reduce((s, r) => s + r.value, 0));
    const avg = totalMaund > 0 ? round2(totalValue / totalMaund) : 0;

    const sections = [{
        title: 'জাতভিত্তিক স্টক',
        columns: [
            { key: 'name', label: 'জাত', type: 'text' },
            { key: 'maund', label: 'মণ', type: 'maund' },
            { key: 'kg', label: 'কেজি', type: 'number' },
            { key: 'avg', label: 'গড় খরচ ৳/মণ', type: 'money' },
            { key: 'value', label: 'স্টকের মূল্য', type: 'money' }
        ],
        rows: varietyRows,
        footer: { name: 'মোট', maund: totalMaund, kg: round2(rows.reduce((s, r) => s + r.kg, 0)), avg, value: totalValue }
    }];

    if (rows.length > 1) {
        sections.push({
            title: 'গুদামভিত্তিক',
            columns: [
                { key: 'warehouse', label: 'গুদাম', type: 'text' },
                { key: 'variety', label: 'জাত', type: 'text' },
                { key: 'maund', label: 'মণ', type: 'maund' },
                { key: 'avgCost', label: 'গড় খরচ ৳/মণ', type: 'money' },
                { key: 'value', label: 'মূল্য', type: 'money' }
            ],
            rows: rows
                .map(r => ({ warehouse: r.warehouse, variety: r.variety, maund: round3(r.maund), avgCost: round2(r.avgCost), value: round2(r.value) }))
                .sort((a, b) => b.value - a.value)
        });
    }

    return {
        summary: [
            { label: 'মোট স্টক', value: totalMaund, type: 'maund' },
            { label: 'স্টকের মূল্য', value: totalValue, type: 'money' },
            { label: 'গড় খরচ / মণ', value: avg, type: 'money' }
        ],
        sections,
        note: 'মূল্য ধরা হয়েছে গড় ক্রয়মূল্যে (আপনার কেনা দামে), আজকের বাজারদরে নয়।'
    };
}

// ====================================================================
// 4) কৃষকভিত্তিক ক্রয়
// ====================================================================
export async function queryFarmerPurchases({ start, end, farmerId }) {
    let rows = await getPurchaseReport(start, end);
    if (farmerId) rows = rows.filter(r => r.farmer_id === farmerId);
    if (!rows.length) return empty('এই সময়ে কোনো ক্রয় নেই।');

    const map = new Map();
    rows.forEach(r => {
        const key = r.farmer_id || 'unknown';
        if (!map.has(key)) map.set(key, { name: r.farmers?.name || 'Unknown', village: r.farmers?.village || '', count: 0, maund: 0, value: 0, paid: 0 });
        const f = map.get(key);
        f.count += 1;
        f.maund += Number(r.maund) || 0;
        f.value += Number(r.gross_amount) || 0;
        f.paid += Number(r.amount_paid) || 0;
    });

    const farmerRows = [...map.values()]
        .map(f => ({ name: f.name, village: f.village, count: f.count, maund: round3(f.maund), value: round2(f.value), paid: round2(f.paid), due: dueOf(f.value, f.paid) }))
        .sort((a, b) => b.maund - a.maund);

    const sum = (key) => farmerRows.reduce((s, r) => s + r[key], 0);
    const top = farmerRows[0];

    const sections = [{
        title: 'কৃষকভিত্তিক ক্রয় (বেশি মণ আগে)',
        columns: [
            { key: 'name', label: 'কৃষক', type: 'text' },
            { key: 'village', label: 'গ্রাম', type: 'text' },
            { key: 'count', label: 'বার', type: 'int' },
            { key: 'maund', label: 'মণ', type: 'maund' },
            { key: 'value', label: 'মূল্য', type: 'money' },
            { key: 'paid', label: 'পরিশোধ', type: 'money' },
            { key: 'due', label: 'বাকি', type: 'money' }
        ],
        rows: farmerRows,
        footer: { name: 'মোট', village: '', count: sum('count'), maund: round3(sum('maund')), value: round2(sum('value')), paid: round2(sum('paid')), due: round2(sum('due')) }
    }];

    // One farmer chosen -> also list every invoice
    if (farmerId) {
        sections.push({
            title: 'চালান তালিকা',
            columns: [
                { key: 'invoice_no', label: 'চালান', type: 'text' },
                { key: 'purchase_date', label: 'তারিখ', type: 'date' },
                { key: 'variety', label: 'জাত', type: 'text' },
                { key: 'maund', label: 'মণ', type: 'maund' },
                { key: 'price', label: '৳/মণ', type: 'money' },
                { key: 'gross_amount', label: 'মূল্য', type: 'money' },
                { key: 'due', label: 'বাকি', type: 'money' }
            ],
            rows: rows.map(r => ({
                invoice_no: r.invoice_no,
                purchase_date: r.purchase_date,
                variety: r.paddy_varieties?.name || '-',
                maund: round3(Number(r.maund) || 0),
                price: Number(r.price_per_maund) || 0,
                gross_amount: Number(r.gross_amount) || 0,
                due: dueOf(r.gross_amount, r.amount_paid)
            }))
        });
    }

    return {
        summary: [
            { label: 'কৃষক', value: farmerRows.length, type: 'int' },
            { label: 'মোট মণ', value: round3(sum('maund')), type: 'maund' },
            { label: 'মোট মূল্য', value: round2(sum('value')), type: 'money' },
            { label: 'সবচেয়ে বেশি ধান দিয়েছেন', value: `${top.name} (${round3(top.maund)} মণ)`, type: 'text' }
        ],
        sections
    };
}

// ====================================================================
// 5) খরচ (গত ৭ দিন / এক মাস ...)
// ====================================================================
const prettyCategory = (c) => String(c || 'other').replace(/_/g, ' ').replace(/\b\w/g, m => m.toUpperCase());

export async function queryExpenses({ start, end, periodKey }) {
    const r = await getCombinedCostReport(start, end);
    if (r.grandTotal <= 0) return empty('এই সময়ে কোনো খরচ নেই।');

    const catRows = Object.entries(r.expensesByCategory)
        .map(([category, amount]) => ({ category: prettyCategory(category), amount: round2(amount), share: r.totalOperatingExpense > 0 ? (amount / r.totalOperatingExpense) * 100 : 0 }))
        .sort((a, b) => b.amount - a.amount);

    const summary = [
        { label: 'মোট খরচ', value: round2(r.grandTotal), type: 'money' },
        { label: 'অপারেটিং খরচ (Expenses)', value: round2(r.totalOperatingExpense), type: 'money' },
        { label: 'ক্রয়ের সাথে যুক্ত খরচ', value: round2(r.totalPurchaseCost), type: 'money' },
        { label: 'বিক্রয়ের সাথে যুক্ত খরচ', value: round2(r.totalSalesCost), type: 'money' }
    ];
    if (periodKey !== 'all') {
        summary.push({ label: 'দৈনিক গড় খরচ', value: round2(r.grandTotal / daysInRange(start, end)), type: 'money' });
    }

    const sections = [];
    if (catRows.length) {
        sections.push({
            title: 'ক্যাটাগরি অনুযায়ী অপারেটিং খরচ',
            columns: [
                { key: 'category', label: 'ক্যাটাগরি', type: 'text' },
                { key: 'amount', label: 'টাকা', type: 'money' },
                { key: 'share', label: 'ভাগ', type: 'percent' }
            ],
            rows: catRows,
            footer: { category: 'মোট', amount: round2(r.totalOperatingExpense), share: 100 }
        });
    }
    sections.push({
        title: 'ক্রয় আর বিক্রয়ের সাথে যুক্ত খরচ',
        columns: [
            { key: 'item', label: 'খাত', type: 'text' },
            { key: 'purchase', label: 'ক্রয়ে', type: 'money' },
            { key: 'sales', label: 'বিক্রয়ে', type: 'money' }
        ],
        rows: [
            { item: 'ট্রান্সপোর্ট', purchase: r.purchaseCosts.transport, sales: r.salesCosts.transport },
            { item: 'শ্রমিক', purchase: r.purchaseCosts.labour, sales: r.salesCosts.labour },
            { item: 'খাবার', purchase: r.purchaseCosts.food, sales: 0 },
            { item: 'কমিশন', purchase: 0, sales: r.salesCosts.commission },
            { item: 'অন্যান্য', purchase: r.purchaseCosts.other, sales: r.salesCosts.other }
        ],
        footer: { item: 'মোট', purchase: round2(r.totalPurchaseCost), sales: round2(r.totalSalesCost) }
    });

    return { summary, sections };
}

// ====================================================================
// 6) বর্তমান মূলধনের অবস্থা
// ====================================================================
export async function queryCapitalPosition() {
    const [cashRow, stockRows, sales, purchases, advRes] = await Promise.all([
        getCashBalance(),
        loadStockRows(null),
        fetchAllRows(() => supabase.from('sales').select('id, gross_amount, amount_received').order('id')),
        fetchAllRows(() => supabase.from('purchases').select('id, gross_amount, amount_paid').order('id')),
        supabase.from('farmer_advance_balance').select('balance').gt('balance', 0)
    ]);
    if (advRes.error) throw advRes.error;

    const cash = round2(Number(cashRow?.cash_balance) || 0);
    const stockValue = round2(stockRows.reduce((s, r) => s + r.value, 0));

    const receivableList = sales.map(s => dueOf(s.gross_amount, s.amount_received)).filter(x => x > 0);
    const payableList = purchases.map(p => dueOf(p.gross_amount, p.amount_paid)).filter(x => x > 0);
    const receivable = round2(receivableList.reduce((s, x) => s + x, 0));
    const payable = round2(payableList.reduce((s, x) => s + x, 0));
    const advances = round2(advRes.data.reduce((s, x) => s + Number(x.balance), 0));

    const total = round2(cash + stockValue + receivable + advances - payable);

    return {
        summary: [
            { label: 'মোট মূলধন (আনুমানিক)', value: total, type: 'money' },
            { label: 'নগদ ক্যাশ', value: cash, type: 'money' },
            { label: 'স্টকের মূল্য', value: stockValue, type: 'money' }
        ],
        sections: [{
            title: 'মূলধনের হিসাব',
            columns: [
                { key: 'item', label: 'খাত', type: 'text' },
                { key: 'amount', label: 'টাকা', type: 'money' },
                { key: 'note', label: 'বিবরণ', type: 'text' }
            ],
            rows: [
                { item: '＋ নগদ ক্যাশ', amount: cash, note: 'Cash Book অনুযায়ী ব্যালেন্স' },
                { item: '＋ স্টকের মূল্য', amount: stockValue, note: 'গড় ক্রয়মূল্যে, বাজারদরে নয়' },
                { item: '＋ ক্রেতাদের কাছে পাওনা', amount: receivable, note: `${receivableList.length} টি চালানে বাকি` },
                { item: '＋ কৃষকদের কাছে অগ্রিম', amount: advances, note: 'কৃষককে দেওয়া, এখনো ধান আসেনি' },
                { item: '－ কৃষকদের দেনা', amount: -payable, note: `${payableList.length} টি ক্রয়ে বাকি` }
            ],
            footer: { item: 'মোট মূলধন', amount: total, note: '' }
        }],
        note: 'সূত্র: নগদ + স্টক + ক্রেতার পাওনা + কৃষকের অগ্রিম − কৃষকের দেনা। এটা আনুমানিক, কারণ স্টক কেনা দামে ধরা।'
    };
}


// ====================================================================
// 7) চালানভিত্তিক লাভ
// ====================================================================
export async function queryInvoiceProfit({ start, end }) {
    const rows = await getSalesReport(start, end);
    if (!rows.length) return empty('এই সময়ে কোনো বিক্রি নেই।');

    const list = rows
        .map(r => {
            const maund = Number(r.maund) || 0;
            const profit = Number(r.net_profit) || 0;
            return {
                invoice_no: r.invoice_no,
                sale_date: r.sale_date,
                buyer: r.buyers?.name || '-',
                variety: r.paddy_varieties?.name || '-',
                maund: round3(maund),
                net_amount: Number(r.net_amount) || 0,
                profit: round2(profit),
                perMaund: maund > 0 ? round2(profit / maund) : 0
            };
        })
        .sort((a, b) => b.profit - a.profit);

    const totalProfit = round2(list.reduce((s, r) => s + r.profit, 0));
    const totalMaund = list.reduce((s, r) => s + r.maund, 0);
    const best = list[0];
    const worst = list[list.length - 1];

    return {
        summary: [
            { label: 'চালান সংখ্যা', value: list.length, type: 'int' },
            { label: 'মোট লাভ (বিক্রয় থেকে)', value: totalProfit, type: 'money' },
            { label: 'গড় লাভ / চালান', value: round2(totalProfit / list.length), type: 'money' },
            { label: 'গড় লাভ / মণ', value: totalMaund > 0 ? round2(totalProfit / totalMaund) : 0, type: 'money' },
            { label: 'সবচেয়ে বেশি লাভ', value: `${best.invoice_no} (৳${best.profit})`, type: 'text' },
            { label: 'সবচেয়ে কম লাভ', value: `${worst.invoice_no} (৳${worst.profit})`, type: 'text' }
        ],
        sections: [{
            title: 'চালান (বেশি লাভ আগে)',
            columns: [
                { key: 'invoice_no', label: 'চালান', type: 'text' },
                { key: 'sale_date', label: 'তারিখ', type: 'date' },
                { key: 'buyer', label: 'ক্রেতা', type: 'text' },
                { key: 'variety', label: 'জাত', type: 'text' },
                { key: 'maund', label: 'মণ', type: 'maund' },
                { key: 'net_amount', label: 'নেট', type: 'money' },
                { key: 'profit', label: 'লাভ', type: 'money' },
                { key: 'perMaund', label: 'লাভ/মণ', type: 'money' }
            ],
            rows: list
        }],
        note: 'প্রতিটা চালানের লাভ বিক্রির সময়ের গড় ক্রয়মূল্য ধরে হিসাব করা। স্টক Loss/Gain এখানে ধরা হয়নি।'
    };
}

// ====================================================================
// 8) সবচেয়ে লাভজনক জাত
// ====================================================================
export async function queryBestVariety({ start, end }) {
    const all = await getVarietyBreakdown(start, end);
    const rows = all.filter(r => r.salesMaund > 0);
    if (!rows.length) return empty('এই সময়ে কোনো জাতের বিক্রি নেই।');

    const byTotal = [...rows].sort((a, b) => b.totalProfit - a.totalProfit);
    const byPerMaund = [...rows].sort((a, b) => b.profitPerMaund - a.profitPerMaund);

    return {
        summary: [
            { label: 'সবচেয়ে বেশি মোট লাভ', value: `${byTotal[0].variety_name} (৳${round2(byTotal[0].totalProfit)})`, type: 'text' },
            { label: 'সবচেয়ে বেশি লাভ / মণ', value: `${byPerMaund[0].variety_name} (৳${round2(byPerMaund[0].profitPerMaund)})`, type: 'text' }
        ],
        sections: [{
            title: 'জাতভিত্তিক লাভ (মোট লাভ অনুযায়ী)',
            columns: [
                { key: 'variety_name', label: 'জাত', type: 'text' },
                { key: 'salesMaund', label: 'বিক্রি (মণ)', type: 'maund' },
                { key: 'avgPurchasePrice', label: 'গড় কেনা ৳/মণ', type: 'money' },
                { key: 'avgSellingPrice', label: 'গড় বেচা ৳/মণ', type: 'money' },
                { key: 'totalProfit', label: 'মোট লাভ', type: 'money' },
                { key: 'profitPerMaund', label: 'লাভ/মণ', type: 'money' }
            ],
            rows: byTotal.map(r => ({
                variety_name: r.variety_name,
                salesMaund: round3(r.salesMaund),
                avgPurchasePrice: round2(r.avgPurchasePrice),
                avgSellingPrice: round2(r.avgSellingPrice),
                totalProfit: round2(r.totalProfit),
                profitPerMaund: round2(r.profitPerMaund)
            }))
        }],
        note: 'লাভে স্টক Loss/Gain যুক্ত (Analytics পেজের মতোই)। শুধু যে জাত এই সময়ে বিক্রি হয়েছে সেগুলো দেখানো হয়েছে।'
    };
}

// ====================================================================
// 9) বকেয়া: কৃষকদের দেনা আর ক্রেতাদের পাওনা
// ====================================================================
export async function queryDues() {
    const [purchases, sales] = await Promise.all([
        fetchAllRows(() => supabase.from('purchases').select('id, farmer_id, gross_amount, amount_paid, farmers(name, village)').order('id')),
        fetchAllRows(() => supabase.from('sales').select('id, buyer_id, gross_amount, amount_received, buyers(name)').order('id'))
    ]);

    const group = (rows, idKey, paidKey, nameOf, subOf) => {
        const map = new Map();
        rows.forEach(r => {
            const due = dueOf(r.gross_amount, r[paidKey]);
            if (due <= 0) return;
            const key = r[idKey] || 'unknown';
            if (!map.has(key)) map.set(key, { name: nameOf(r), sub: subOf(r), count: 0, due: 0 });
            const e = map.get(key);
            e.count += 1; e.due += due;
        });
        return [...map.values()].map(e => ({ ...e, due: round2(e.due) })).sort((a, b) => b.due - a.due);
    };

    const farmers = group(purchases, 'farmer_id', 'amount_paid', r => r.farmers?.name || 'Unknown', r => r.farmers?.village || '');
    const buyers = group(sales, 'buyer_id', 'amount_received', r => r.buyers?.name || 'Unknown', () => '');

    const farmerTotal = round2(farmers.reduce((s, e) => s + e.due, 0));
    const buyerTotal = round2(buyers.reduce((s, e) => s + e.due, 0));

    if (!farmers.length && !buyers.length) return empty('কারো কাছে কোনো বাকি নেই।');

    const sections = [];
    if (buyers.length) {
        sections.push({
            title: 'ক্রেতাদের কাছে আপনার পাওনা',
            columns: [
                { key: 'name', label: 'ক্রেতা', type: 'text' },
                { key: 'count', label: 'চালান', type: 'int' },
                { key: 'due', label: 'পাওনা', type: 'money' }
            ],
            rows: buyers,
            footer: { name: 'মোট', count: buyers.reduce((s, e) => s + e.count, 0), due: buyerTotal }
        });
    }
    if (farmers.length) {
        sections.push({
            title: 'কৃষকদের কাছে আপনার দেনা',
            columns: [
                { key: 'name', label: 'কৃষক', type: 'text' },
                { key: 'sub', label: 'গ্রাম', type: 'text' },
                { key: 'count', label: 'ক্রয়', type: 'int' },
                { key: 'due', label: 'দেনা', type: 'money' }
            ],
            rows: farmers,
            footer: { name: 'মোট', sub: '', count: farmers.reduce((s, e) => s + e.count, 0), due: farmerTotal }
        });
    }

    return {
        summary: [
            { label: 'ক্রেতাদের কাছে পাওনা', value: buyerTotal, type: 'money' },
            { label: 'কৃষকদের কাছে দেনা', value: farmerTotal, type: 'money' },
            { label: 'নিট (পাওনা − দেনা)', value: round2(buyerTotal - farmerTotal), type: 'money' }
        ],
        sections
    };
}

// ====================================================================
// 10) কৃষককে অগ্রিম দেওয়া টাকার হিসাব
// ====================================================================
const METHOD_LABEL = { cash: 'Cash', bank: 'Bank', mobile_banking: 'Mobile Banking' };

export async function queryAdvances({ start, end, farmerId, periodKey }) {
    const [overview, entries] = await Promise.all([
        getAdvanceOverview(),
        fetchAllRows(() => {
            let query = supabase
                .from('farmer_advances')
                .select('id, farmer_id, entry_type, amount, entry_date, payment_method, remarks, farmers(name, village)')
                .gte('entry_date', start)
                .lte('entry_date', end);
            if (farmerId) query = query.eq('farmer_id', farmerId);
            return query.order('entry_date', { ascending: false }).order('id');
        })
    ]);

    // Position now (all time): one row per farmer who ever received an advance
    const farmerRows = farmerId ? overview.filter(r => r.farmer_id === farmerId) : overview;
    if (!farmerRows.length) {
        return empty(farmerId ? 'এই কৃষককে কোনো অগ্রিম দেওয়া হয়নি।' : 'এখনো কোনো কৃষককে অগ্রিম দেওয়া হয়নি।');
    }

    const sum = (key) => round2(farmerRows.reduce((s, r) => s + r[key], 0));
    const holding = farmerRows.filter(r => r.balance > 0);
    const shownRows = farmerId ? farmerRows : holding;                          // rows drawn in the table
    const sumShown = (key) => round2(shownRows.reduce((s, r) => s + r[key], 0)); // so the footer matches the table

    // Activity inside the chosen period
    const givenInPeriod = round2(entries.filter(e => e.entry_type === 'given').reduce((s, e) => s + Number(e.amount), 0));
    const refundInPeriod = round2(entries.filter(e => e.entry_type === 'refund').reduce((s, e) => s + Number(e.amount), 0));

    const sections = [{
        title: farmerId ? 'এই কৃষকের অগ্রিমের অবস্থা' : 'কৃষকভিত্তিক অগ্রিম বাকি (বেশি বাকি আগে)',
        columns: [
            { key: 'name', label: 'কৃষক', type: 'text' },
            { key: 'village', label: 'গ্রাম', type: 'text' },
            { key: 'total_given', label: 'মোট দেওয়া', type: 'money' },
            { key: 'total_refunded', label: 'ফেরত', type: 'money' },
            { key: 'total_adjusted', label: 'ধানের দামে কাটা', type: 'money' },
            { key: 'balance', label: 'বাকি', type: 'money' }
        ],
        rows: shownRows,
        footer: {
            name: 'মোট', village: '',
            total_given: sumShown('total_given'), total_refunded: sumShown('total_refunded'),
            total_adjusted: sumShown('total_adjusted'), balance: sumShown('balance')
        }
    }];

    if (entries.length) {
        sections.push({
            title: 'এই সময়ের অগ্রিম লেনদেন (নতুন আগে)',
            columns: [
                { key: 'entry_date', label: 'তারিখ', type: 'date' },
                { key: 'name', label: 'কৃষক', type: 'text' },
                { key: 'kind', label: 'ধরন', type: 'text' },
                { key: 'method', label: 'মাধ্যম', type: 'text' },
                { key: 'amount', label: 'টাকা', type: 'money' },
                { key: 'remarks', label: 'মন্তব্য', type: 'text' }
            ],
            rows: entries.map(e => ({
                entry_date: e.entry_date,
                name: e.farmers?.name || 'Unknown',
                kind: e.entry_type === 'given' ? 'অগ্রিম দেওয়া' : 'ফেরত পেয়েছি',
                method: METHOD_LABEL[e.payment_method] || e.payment_method || '',
                amount: Number(e.amount),
                remarks: e.remarks || ''
            }))
        });
    }

    return {
        summary: [
            { label: 'মোট অগ্রিম বাকি (এখন)', value: sum('balance'), type: 'money' },
            { label: farmerId ? 'অগ্রিম বাকি আছে' : 'কতজনের কাছে বাকি', value: holding.length, type: 'int' },
            { label: 'এই সময়ে অগ্রিম দেওয়া', value: givenInPeriod, type: 'money' },
            { label: 'এই সময়ে ফেরত পেয়েছি', value: refundInPeriod, type: 'money' },
            { label: 'সব সময়ে মোট দেওয়া', value: sum('total_given'), type: 'money' }
        ],
        sections,
        note: 'বাকি = মোট দেওয়া − ফেরত − ধানের দামে কাটা। সময় বদলালে শুধু "এই সময়ে" কার্ড আর লেনদেনের তালিকা বদলায়; কৃষকভিত্তিক বাকি সবসময় বর্তমান অবস্থা দেখায়।'
    };
}


// ====================================================================
// STOCK AGE  (FIFO: the oldest paddy is assumed to be sold first)
// ====================================================================
const AGE_BUCKETS = [
    { key: 'b1', label: '০–১৫ দিন', from: 0, to: 15 },
    { key: 'b2', label: '১৬–৩০ দিন', from: 16, to: 30 },
    { key: 'b3', label: '৩১–৬০ দিন', from: 31, to: 60 },
    { key: 'b4', label: '৬১+ দিন', from: 61, to: Infinity }
];
const bucketOf = (age) => AGE_BUCKETS.find(b => age >= b.from && age <= b.to);

const dayNumber = (isoDate) => {
    const [y, m, d] = String(isoDate).slice(0, 10).split('-').map(Number);
    return Math.round(new Date(y, m - 1, d).getTime() / 86400000);
};

// Rebuilds, for every warehouse + variety that has stock, the lots that are still in the
// godown (date they came in + kg), by replaying all stock movements in date order:
// every outgoing movement (sale, loss) removes paddy from the OLDEST lot first.
async function loadStockLots(varietyId = null) {
    const stock = await loadStockRows(varietyId);
    if (!stock.length) return { stock, lots: [] };

    const combos = new Set(stock.map(r => `${r.warehouse_id}|${r.variety_id}`));

    const [movements, purchases, sales, damages] = await Promise.all([
        fetchAllRows(() => supabase.from('stock_movements')
            .select('warehouse_id, paddy_variety_id, weight_kg, movement_type, reference_purchase_id, reference_sale_id, reference_damage_id, created_at')
            .order('created_at', { ascending: true }).order('id')),
        fetchAllRows(() => supabase.from('purchases').select('id, purchase_date').order('id')),
        fetchAllRows(() => supabase.from('sales').select('id, sale_date').order('id')),
        fetchAllRows(() => supabase.from('damaged_stock').select('id, damage_date').order('id'))
    ]);

    const purchaseDate = new Map(purchases.map(p => [p.id, p.purchase_date]));
    const saleDate = new Map(sales.map(x => [x.id, x.sale_date]));
    const damageDate = new Map(damages.map(x => [x.id, x.damage_date]));

    // The date a movement really belongs to (not the day it was typed in)
    const dateOf = (m) =>
        purchaseDate.get(m.reference_purchase_id) ||
        saleDate.get(m.reference_sale_id) ||
        damageDate.get(m.reference_damage_id) ||
        toLocalISODate(new Date(m.created_at));

    const byCombo = new Map();
    movements.forEach(m => {
        const key = `${m.warehouse_id}|${m.paddy_variety_id}`;
        if (!combos.has(key)) return;
        if (!byCombo.has(key)) byCombo.set(key, []);
        byCombo.get(key).push({ date: dateOf(m), kg: Number(m.weight_kg), created: m.created_at });
    });

    const today = dayNumber(toLocalISODate(new Date()));
    const lots = [];

    stock.forEach(row => {
        const events = (byCombo.get(`${row.warehouse_id}|${row.variety_id}`) || [])
            .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (b.kg > 0) - (a.kg > 0) || (a.created < b.created ? -1 : 1)));

        const open = []; // lots still in the godown, oldest first
        events.forEach(ev => {
            if (ev.kg > 0) {
                open.push({ date: ev.date, kg: ev.kg });
            } else {
                let toRemove = -ev.kg;
                while (toRemove > 0.0001 && open.length) {
                    const take = Math.min(open[0].kg, toRemove);
                    open[0].kg -= take;
                    toRemove -= take;
                    if (open[0].kg <= 0.0001) open.shift();
                }
            }
        });

        open.forEach(l => lots.push({
            warehouse_id: row.warehouse_id,
            warehouse: row.warehouse,
            variety_id: row.variety_id,
            variety: row.variety,
            kg: l.kg,
            maund: l.kg / row.kgPerMaund,
            age: Math.max(0, today - dayNumber(l.date)),
            date: l.date,
            avgCost: row.avgCost
        }));
    });

    return { stock, lots };
}

const lotValue = (l) => l.maund * l.avgCost;

// ---- স্টকের বয়স ----

export async function queryStockAge({ varietyId }) {
    const { lots } = await loadStockLots(varietyId || null);
    if (!lots.length) return empty(varietyId ? 'এই জাতের কোনো স্টক নেই।' : 'গুদামে কোনো স্টক নেই।');

    const totalMaund = lots.reduce((s, l) => s + l.maund, 0);
    const totalKg = lots.reduce((s, l) => s + l.kg, 0);
    const avgAge = totalKg > 0 ? lots.reduce((s, l) => s + l.age * l.kg, 0) / totalKg : 0;
    const oldest = lots.reduce((a, b) => (b.age > a.age ? b : a));
    const old = lots.filter(l => l.age >= 61);
    const oldMaund = old.reduce((s, l) => s + l.maund, 0);
    const oldValue = old.reduce((s, l) => s + lotValue(l), 0);

    // Age groups
    const bucketRows = AGE_BUCKETS.map(b => {
        const inB = lots.filter(l => bucketOf(l.age).key === b.key);
        const md = inB.reduce((s, l) => s + l.maund, 0);
        return { label: b.label, maund: round3(md), share: totalMaund > 0 ? (md / totalMaund) * 100 : 0, value: round2(inB.reduce((s, l) => s + lotValue(l), 0)) };
    });

    // Per warehouse + variety
    const combos = new Map();
    lots.forEach(l => {
        const key = `${l.warehouse_id}|${l.variety_id}`;
        if (!combos.has(key)) combos.set(key, { warehouse: l.warehouse, variety: l.variety, total: 0, kg: 0, ageKg: 0, oldest: 0, b1: 0, b2: 0, b3: 0, b4: 0 });
        const c = combos.get(key);
        c.total += l.maund; c.kg += l.kg; c.ageKg += l.age * l.kg;
        c.oldest = Math.max(c.oldest, l.age);
        c[bucketOf(l.age).key] += l.maund;
    });
    const comboRows = [...combos.values()]
        .map(c => ({ warehouse: c.warehouse, variety: c.variety, total: round3(c.total), b1: round3(c.b1), b2: round3(c.b2), b3: round3(c.b3), b4: round3(c.b4), oldest: c.oldest, avgAge: Math.round(c.ageKg / c.kg) }))
        .sort((a, b) => b.oldest - a.oldest);

    return {
        summary: [
            { label: 'মোট স্টক', value: round3(totalMaund), type: 'maund' },
            { label: 'গড় বয়স (দিন)', value: Math.round(avgAge), type: 'int' },
            { label: 'সবচেয়ে পুরনো স্টক', value: `${oldest.age} দিন (${oldest.variety}, ${oldest.warehouse})`, type: 'text' },
            { label: '৬১+ দিনের স্টক', value: round3(oldMaund), type: 'maund' },
            { label: '৬১+ দিনের স্টকের মূল্য', value: round2(oldValue), type: 'money' }
        ],
        sections: [
            {
                title: 'বয়সের ভাগ',
                columns: [
                    { key: 'label', label: 'বয়স', type: 'text' },
                    { key: 'maund', label: 'মণ', type: 'maund' },
                    { key: 'share', label: 'ভাগ', type: 'percent' },
                    { key: 'value', label: 'মূল্য', type: 'money' }
                ],
                rows: bucketRows,
                footer: { label: 'মোট', maund: round3(totalMaund), share: 100, value: round2(bucketRows.reduce((s, r) => s + r.value, 0)) }
            },
            {
                title: 'জাত ও গুদাম অনুযায়ী (পুরনো আগে)',
                columns: [
                    { key: 'variety', label: 'জাত', type: 'text' },
                    { key: 'warehouse', label: 'গুদাম', type: 'text' },
                    { key: 'total', label: 'মোট মণ', type: 'maund' },
                    { key: 'b1', label: '০–১৫', type: 'maund' },
                    { key: 'b2', label: '১৬–৩০', type: 'maund' },
                    { key: 'b3', label: '৩১–৬০', type: 'maund' },
                    { key: 'b4', label: '৬১+', type: 'maund' },
                    { key: 'oldest', label: 'সবচেয়ে পুরনো (দিন)', type: 'int' },
                    { key: 'avgAge', label: 'গড় বয়স (দিন)', type: 'int' }
                ],
                rows: comboRows
            }
        ],
        note: 'ধরা হয়েছে আগে কেনা ধান আগে বিক্রি হয়েছে (FIFO)। ধান মিশে গেলে আসল ক্রম একটু আলাদা হতে পারে, তাই এটা আনুমানিক। মূল্য ধরা হয়েছে গড় ক্রয়মূল্যে।'
    };
}

// ---- ধীরে চলা স্টক ----
export async function queryOldStock({ days }) {
    const limit = Number(days) || 30;
    const [{ lots }, sales] = await Promise.all([
        loadStockLots(null),
        fetchAllRows(() => supabase.from('sales').select('id, warehouse_id, paddy_variety_id, sale_date').order('id'))
    ]);
    if (!lots.length) return empty('গুদামে কোনো স্টক নেই।');

    const old = lots.filter(l => l.age > limit);
    if (!old.length) return empty(`কোনো স্টকই ${limit} দিনের বেশি পুরনো নয়। 👍`);

    const lastSale = new Map();
    sales.forEach(x => {
        const key = `${x.warehouse_id}|${x.paddy_variety_id}`;
        if (!lastSale.has(key) || x.sale_date > lastSale.get(key)) lastSale.set(key, x.sale_date);
    });
    const today = dayNumber(toLocalISODate(new Date()));

    const combos = new Map();
    lots.forEach(l => {
        const key = `${l.warehouse_id}|${l.variety_id}`;
        if (!combos.has(key)) combos.set(key, { warehouse: l.warehouse, variety: l.variety, total: 0, oldMd: 0, oldValue: 0, oldest: 0, key });
        const c = combos.get(key);
        c.total += l.maund;
        if (l.age > limit) { c.oldMd += l.maund; c.oldValue += lotValue(l); c.oldest = Math.max(c.oldest, l.age); }
    });

    const rows = [...combos.values()]
        .filter(c => c.oldMd > 0)
        .map(c => {
            const ls = lastSale.get(c.key);
            return {
                variety: c.variety, warehouse: c.warehouse,
                total: round3(c.total), oldMd: round3(c.oldMd), oldValue: round2(c.oldValue), oldest: c.oldest,
                sinceSale: ls ? Math.max(0, today - dayNumber(ls)) : 'কখনো বিক্রি হয়নি'
            };
        })
        .sort((a, b) => b.oldValue - a.oldValue);

    const totalOldMd = round3(rows.reduce((s, r) => s + r.oldMd, 0));
    const totalOldValue = round2(rows.reduce((s, r) => s + r.oldValue, 0));
    const totalStockValue = lots.reduce((s, l) => s + lotValue(l), 0);

    return {
        summary: [
            { label: `${limit} দিনের বেশি পুরনো স্টক`, value: totalOldMd, type: 'maund' },
            { label: 'এতে আটকে থাকা টাকা', value: totalOldValue, type: 'money' },
            { label: 'মোট স্টকের কত ভাগ', value: totalStockValue > 0 ? (totalOldValue / totalStockValue) * 100 : 0, type: 'percent' },
            { label: 'সবচেয়ে পুরনো', value: `${Math.max(...rows.map(r => r.oldest))} দিন`, type: 'text' }
        ],
        sections: [{
            title: `${limit} দিনের বেশি পুরনো স্টক (বেশি টাকা আটকে থাকা আগে)`,
            columns: [
                { key: 'variety', label: 'জাত', type: 'text' },
                { key: 'warehouse', label: 'গুদাম', type: 'text' },
                { key: 'total', label: 'মোট স্টক (মণ)', type: 'maund' },
                { key: 'oldMd', label: 'পুরনো অংশ (মণ)', type: 'maund' },
                { key: 'oldValue', label: 'আটকে থাকা টাকা', type: 'money' },
                { key: 'oldest', label: 'সবচেয়ে পুরনো (দিন)', type: 'int' },
                { key: 'sinceSale', label: 'শেষ বিক্রি (দিন আগে)', type: 'int' }
            ],
            rows,
            footer: { variety: 'মোট', warehouse: '', total: round3(rows.reduce((s, r) => s + r.total, 0)), oldMd: totalOldMd, oldValue: totalOldValue, oldest: '', sinceSale: '' }
        }],
        note: 'বয়স ধরা হয়েছে FIFO নিয়মে (আগে কেনা আগে বিক্রি)। "শেষ বিক্রি" মানে ওই জাত আর গুদামের সর্বশেষ বিক্রির পর কত দিন গেছে।'
    };
}

// ====================================================================
// এই মাস বনাম গত মাস
// ====================================================================
async function periodMetrics(start, end) {
    const [purchases, sales, expenses, loss, gain] = await Promise.all([
        getPurchaseReport(start, end),
        getSalesReport(start, end),
        getExpenseReport(start, end),
        getInventoryLossesForPeriod(start, end),
        getInventoryGainsForPeriod(start, end)
    ]);
    const sum = (rows, f) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
    const purchaseSide = sum(purchases, p => Number(p.transport_cost) + Number(p.labour_cost) + Number(p.food_cost) + Number(p.other_expenses));
    const salesSide = sum(sales, x => Number(x.transport_cost) + Number(x.labour_cost) + Number(x.commission) + Number(x.other_expenses));

    return {
        purchaseMd: sum(purchases, p => p.maund),
        purchaseValue: sum(purchases, p => p.gross_amount),
        salesMd: sum(sales, x => x.maund),
        salesValue: sum(sales, x => x.gross_amount),
        profit: sum(sales, x => x.net_profit) - loss + gain,
        expenses: sum(expenses, e => e.amount) + purchaseSide + salesSide
    };
}

export async function queryMonthCompare(now = new Date()) {
    const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
    const iso = (date) => toLocalISODate(date);

    const cur = { start: iso(new Date(y, m, 1)), end: iso(now) };
    const prevStart = new Date(y, m - 1, 1);
    const prevEnd = new Date(y, m, 0);                                        // last day of last month
    const prevSameEnd = new Date(y, m - 1, Math.min(d, prevEnd.getDate()));   // same day-of-month, last month
    const prevSame = { start: iso(prevStart), end: iso(prevSameEnd) };
    const prevFull = { start: iso(prevStart), end: iso(prevEnd) };

    const [a, b, c] = await Promise.all([
        periodMetrics(cur.start, cur.end),
        periodMetrics(prevSame.start, prevSame.end),
        periodMetrics(prevFull.start, prevFull.end)
    ]);

    const lines = [
        { label: 'ক্রয় (মণ)', key: 'purchaseMd', type: 'maund' },
        { label: 'ক্রয়ের মূল্য', key: 'purchaseValue', type: 'money' },
        { label: 'বিক্রয় (মণ)', key: 'salesMd', type: 'maund' },
        { label: 'বিক্রয়ের মূল্য', key: 'salesValue', type: 'money' },
        { label: 'লাভ (Loss/Gain সহ)', key: 'profit', type: 'money' },
        { label: 'মোট খরচ', key: 'expenses', type: 'money' }
    ];

    const rows = lines.map(l => {
        const now_ = a[l.key], before = b[l.key];
        const diff = now_ - before;
        return {
            metric: l.label,
            cur: { type: l.type, value: l.type === 'maund' ? round3(now_) : round2(now_) },
            prev: { type: l.type, value: l.type === 'maund' ? round3(before) : round2(before) },
            diff: { type: l.type, value: l.type === 'maund' ? round3(diff) : round2(diff) },
            pct: { type: 'percent', value: before !== 0 ? (diff / Math.abs(before)) * 100 : null },
            full: { type: l.type, value: l.type === 'maund' ? round3(c[l.key]) : round2(c[l.key]) }
        };
    });

    const dayText = (r) => `${r.start.slice(8)}-${r.start.slice(5, 7)} থেকে ${r.end.slice(8)}-${r.end.slice(5, 7)}`;
    const salesPct = b.salesValue !== 0 ? ((a.salesValue - b.salesValue) / b.salesValue) * 100 : null;

    return {
        summary: [
            { label: 'তুলনার সময়', value: `এই মাস (${dayText(cur)}) বনাম গত মাস (${dayText(prevSame)})`, type: 'text' },
            { label: 'বিক্রয় মূল্যের পরিবর্তন', value: salesPct, type: 'percent' },
            { label: 'লাভের পরিবর্তন', value: round2(a.profit - b.profit), type: 'money' }
        ],
        sections: [{
            title: 'পাশাপাশি তুলনা',
            columns: [
                { key: 'metric', label: 'বিষয়', type: 'text' },
                { key: 'cur', label: 'এই মাস (এখন পর্যন্ত)', type: 'text' },
                { key: 'prev', label: 'গত মাস (একই দিন পর্যন্ত)', type: 'text' },
                { key: 'diff', label: 'পরিবর্তন', type: 'text' },
                { key: 'pct', label: '%', type: 'text' },
                { key: 'full', label: 'গত মাস (পুরো)', type: 'text' }
            ],
            rows
        }],
        note: 'ন্যায্য তুলনার জন্য এই মাসের এখন পর্যন্ত দিনগুলোকে গত মাসের একই দিন পর্যন্ত সময়ের সাথে মেলানো হয়েছে। শেষ কলামে গত মাসের পুরো হিসাব আছে। খরচে ক্রয় আর বিক্রয়ের সাথে যুক্ত খরচও ধরা।'
    };
}

// ---- end of file ----
