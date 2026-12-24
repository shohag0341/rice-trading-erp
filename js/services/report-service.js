// Handles fetching filtered report data for Purchases, Sales, Expenses, Profit
import { supabase } from './supabase-client.js';
import { getInventoryLossesForPeriod, getInventoryGainsForPeriod, getFreeGainMemoValueForPeriod } from './inventory-service.js';
import { toLocalISODate, formatDate } from '../utils/date-format.js';
import { fetchAllRows } from '../utils/fetch-all.js';




// varietyId (optional): only that paddy variety. Leave it out for all varieties.
export async function getPurchaseReport(startDate, endDate, varietyId = null) {
    return fetchAllRows(() => {
        let query = supabase
            .from('purchases')
            .select('*, farmers(id, name, village), warehouses(name), paddy_varieties(name)')
            .gte('purchase_date', startDate)
            .lte('purchase_date', endDate);
        if (varietyId) query = query.eq('paddy_variety_id', varietyId);
        return query.order('purchase_date', { ascending: false }).order('id');
    });
}

// varietyId (optional): only that paddy variety. Leave it out for all varieties.
export async function getSalesReport(startDate, endDate, varietyId = null) {
    return fetchAllRows(() => {
        let query = supabase
            .from('sales')
            .select('*, buyers(id, name, buyer_type), warehouses(name), paddy_varieties(name)')
            .gte('sale_date', startDate)
            .lte('sale_date', endDate);
        if (varietyId) query = query.eq('paddy_variety_id', varietyId);
        return query.order('sale_date', { ascending: false }).order('id');
    });
}

export async function getExpenseReport(startDate, endDate) {
    return fetchAllRows(() => supabase
        .from('expenses')
        .select('*, warehouses(name)')
        .gte('expense_date', startDate)
        .lte('expense_date', endDate)
        .order('expense_date', { ascending: false })
        .order('id'));
}

// Owner's Drawings - Cash Out entries categorized as personal/household use.
// Purely informational (never affects P&L Net Profit or Expenses), but tracked
// here so it can be reviewed and totaled over any date range.
export async function getOwnersDrawingReport(startDate, endDate) {
    const { data, error } = await supabase
        .from('cash_adjustments')
        .select('*')
        .eq('adjustment_type', 'cash_out')
        .eq('category', 'owners_drawing')
        .gte('adjustment_date', startDate)
        .lte('adjustment_date', endDate)
        .order('adjustment_date', { ascending: false });

    if (error) throw error;
    return data;
}

// Profit report combines sales (revenue) and purchases+expenses (cost) for the period

export async function getProfitReport(startDate, endDate) {
    const [sales, expenses, totalInventoryLoss, totalInventoryGain, freeGainMemoValue] = await Promise.all([
        getSalesReport(startDate, endDate),
        getExpenseReport(startDate, endDate),
        getInventoryLossesForPeriod(startDate, endDate),
        getInventoryGainsForPeriod(startDate, endDate),
        getFreeGainMemoValueForPeriod(startDate, endDate)
    ]);

    const totalRevenue = sales.reduce((sum, s) => sum + Number(s.net_amount), 0);
    const totalCogs = sales.reduce((sum, s) => sum + (Number(s.maund) * Number(s.avg_cost_per_maund)), 0);
    const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount), 0);
    const grossProfit = totalRevenue - totalCogs;
    const netProfit = grossProfit - totalExpenses - totalInventoryLoss + totalInventoryGain;

    return { sales, expenses, totalRevenue, totalCogs, totalExpenses, totalInventoryLoss, totalInventoryGain, freeGainMemoValue, grossProfit, netProfit };
}



// Utility: get ISO date string ranges for quick filters
export function getDateRange(rangeType) {
    const today = new Date();
    const format = (d) => toLocalISODate(d);

    switch (rangeType) {
        case 'today':
            return { start: format(today), end: format(today) };

        case 'week': {
            const start = new Date(today);
            start.setDate(today.getDate() - today.getDay());
            return { start: format(start), end: format(today) };
        }

        case 'month': {
            const start = new Date(today.getFullYear(), today.getMonth(), 1);
            return { start: format(start), end: format(today) };
        }

        case 'year': {
            const start = new Date(today.getFullYear(), 0, 1);
            return { start: format(start), end: format(today) };
        }

        default:
            return { start: format(today), end: format(today) };
    }
}




// ---------- Combined Cost Report (Purchase + Sales operational costs, kept separate) ----------
export async function getCombinedCostReport(startDate, endDate) {
    const [purchases, sales, expenses] = await Promise.all([
        getPurchaseReport(startDate, endDate),
        getSalesReport(startDate, endDate),
        getExpenseReport(startDate, endDate)
    ]);

    const purchaseCosts = {
        transport: purchases.reduce((s, p) => s + Number(p.transport_cost), 0),
        labour: purchases.reduce((s, p) => s + Number(p.labour_cost), 0),
        food: purchases.reduce((s, p) => s + Number(p.food_cost), 0),
        other: purchases.reduce((s, p) => s + Number(p.other_expenses), 0),
    };

    const salesCosts = {
        transport: sales.reduce((s, x) => s + Number(x.transport_cost), 0),
        labour: sales.reduce((s, x) => s + Number(x.labour_cost), 0),
        commission: sales.reduce((s, x) => s + Number(x.commission), 0),
        other: sales.reduce((s, x) => s + Number(x.other_expenses), 0),
    };

    const expensesByCategory = {};
    expenses.forEach(e => {
        expensesByCategory[e.category] = (expensesByCategory[e.category] || 0) + Number(e.amount);
    });

    const totalPurchaseCost = purchaseCosts.transport + purchaseCosts.labour + purchaseCosts.food + purchaseCosts.other;
    const totalSalesCost = salesCosts.transport + salesCosts.labour + salesCosts.commission + salesCosts.other;
    const totalOperatingExpense = expenses.reduce((s, e) => s + Number(e.amount), 0);
    const grandTotal = totalPurchaseCost + totalSalesCost + totalOperatingExpense;

    return {
        purchaseCosts, salesCosts, expensesByCategory,
        totalPurchaseCost, totalSalesCost, totalOperatingExpense, grandTotal
    };
}


// ---------- Variety-wise report (purchases or sales), grouped by day / week / month ----------
// Pure function (no database access): feed it the rows from getPurchaseReport / getSalesReport.
//   options.dateField : 'purchase_date' | 'sale_date'
//   options.netField  : 'net_cost' | 'net_amount'
//   options.groupBy   : 'daily' | 'weekly' | 'monthly'
//   options.rangeStart / rangeEnd : 'YYYY-MM-DD' (weekly labels are clipped to this range)
// Value = gross_amount (the paddy price itself, before extra costs / commission).
export function buildVarietyReport(rows, { dateField, netField, groupBy, rangeStart, rangeEnd }) {
    const round2 = (n) => Math.round(n * 100) / 100;
    const round3 = (n) => Math.round(n * 1000) / 1000;
    const parseDay = (str) => {
        const [y, m, d] = String(str).slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, d);
    };

    const varieties = new Map(); // variety id -> totals for the whole range
    const periods = new Map();   // period key -> totals + per-variety rows

    for (const r of rows) {
        const varietyId = r.paddy_variety_id || 'unknown';
        const varietyName = r.paddy_varieties?.name || 'Unknown';
        const maund = Number(r.maund) || 0;
        const value = Number(r.gross_amount) || 0;
        const net = Number(r[netField]) || 0;

        // ---- whole-range totals per variety ----
        if (!varieties.has(varietyId)) varieties.set(varietyId, { id: varietyId, name: varietyName, maund: 0, value: 0, net: 0 });
        const v = varieties.get(varietyId);
        v.maund += maund; v.value += value; v.net += net;

        // ---- which period does this row belong to? ----
        const day = parseDay(r[dateField]);
        let key, label;

        if (groupBy === 'weekly') {
            const weekStart = new Date(day);
            weekStart.setDate(day.getDate() - day.getDay()); // week starts on Sunday, like the rest of the app
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 6);

            key = toLocalISODate(weekStart);
            const from = key < rangeStart ? rangeStart : key;
            const toRaw = toLocalISODate(weekEnd);
            const to = toRaw > rangeEnd ? rangeEnd : toRaw;
            label = `${formatDate(from)} → ${formatDate(to)}`;
        } else if (groupBy === 'monthly') {
            key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}`;
            label = day.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
        } else {
            key = toLocalISODate(day);
            label = formatDate(key);
        }

        if (!periods.has(key)) periods.set(key, { key, label, maund: 0, value: 0, rows: new Map() });
        const p = periods.get(key);
        p.maund += maund; p.value += value;

        if (!p.rows.has(varietyId)) p.rows.set(varietyId, { id: varietyId, name: varietyName, maund: 0, value: 0 });
        const pr = p.rows.get(varietyId);
        pr.maund += maund; pr.value += value;
    }

    const totalMaund = [...varieties.values()].reduce((s, v) => s + v.maund, 0);
    const totalValue = [...varieties.values()].reduce((s, v) => s + v.value, 0);
    const totalNet = [...varieties.values()].reduce((s, v) => s + v.net, 0);

    const summary = [...varieties.values()]
        .map(v => ({
            id: v.id,
            name: v.name,
            maund: round3(v.maund),
            value: round2(v.value),
            net: round2(v.net),
            avg: v.maund > 0 ? round2(v.value / v.maund) : 0,
            share: totalMaund > 0 ? (v.maund / totalMaund) * 100 : 0
        }))
        .sort((a, b) => b.maund - a.maund);

    const periodList = [...periods.values()]
        .sort((a, b) => (a.key < b.key ? 1 : -1)) // newest first
        .map(p => ({
            key: p.key,
            label: p.label,
            maund: round3(p.maund),
            value: round2(p.value),
            rows: [...p.rows.values()]
                .map(x => ({ id: x.id, name: x.name, maund: round3(x.maund), value: round2(x.value) }))
                .sort((a, b) => b.maund - a.maund)
        }));

    return {
        summary,
        periods: periodList,
        totals: {
            transactions: rows.length,
            maund: round3(totalMaund),
            value: round2(totalValue),
            net: round2(totalNet),
            avg: totalMaund > 0 ? round2(totalValue / totalMaund) : 0,
            varietyCount: summary.length
        }
    };
}
