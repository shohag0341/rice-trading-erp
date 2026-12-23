// Handles the farmer advance (অগ্রিম) ledger.
//
// Money flow, in short:
//   - "given"   : advance paid to a farmer before the paddy arrives (cash goes OUT today)
//   - "refund"  : farmer returns advance money to us (cash comes IN)
//   - "adjusted": part of a Purchase's payment that was settled from the advance
//                 (stored on the purchase as `advance_adjusted`, no new cash moves)
// Advance balance = given - refunded - adjusted. The database refuses any change
// that would push this balance below zero.
import { supabase } from './supabase-client.js';

const round2 = (n) => Math.round(n * 100) / 100;

const EMPTY_SUMMARY = { total_given: 0, total_refunded: 0, total_adjusted: 0, balance: 0 };

// ---------- Summary (from the farmer_advance_balance view) ----------
export async function getFarmerAdvanceSummary(farmerId) {
    const { data, error } = await supabase
        .from('farmer_advance_balance')
        .select('*')
        .eq('farmer_id', farmerId)
        .maybeSingle();

    if (error) throw error;
    if (!data) return { ...EMPTY_SUMMARY };

    return {
        total_given: Number(data.total_given),
        total_refunded: Number(data.total_refunded),
        total_adjusted: Number(data.total_adjusted),
        balance: Number(data.balance)
    };
}

// ---------- Pure helper: merge entries + purchases into one ledger with a running balance ----------
// Returned newest first. Each row: { kind, id, date, created_at, amount, signed, balance, ... }
//   signed = effect on the advance balance (+ given, - refund, - adjusted)
export function buildAdvanceLedger(entries, purchases) {
    const rows = [];

    entries.forEach(e => {
        rows.push({
            kind: e.entry_type,                 // 'given' | 'refund'
            id: e.id,
            date: e.entry_date,
            created_at: e.created_at,
            amount: Number(e.amount),
            signed: e.entry_type === 'given' ? Number(e.amount) : -Number(e.amount),
            payment_method: e.payment_method,
            remarks: e.remarks
        });
    });

    purchases.forEach(p => {
        rows.push({
            kind: 'adjusted',
            id: p.id,
            date: p.purchase_date,
            created_at: p.created_at,
            amount: Number(p.advance_adjusted),
            signed: -Number(p.advance_adjusted),
            invoice_no: p.invoice_no
        });
    });

    // Oldest -> newest to compute the running balance
    rows.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        return new Date(a.created_at) - new Date(b.created_at);
    });

    let balance = 0;
    rows.forEach(r => {
        balance = round2(balance + r.signed);
        r.balance = balance;
    });

    return rows.reverse(); // newest first for display
}

export async function getFarmerAdvanceLedger(farmerId) {
    const [entriesRes, purchasesRes] = await Promise.all([
        supabase.from('farmer_advances').select('*').eq('farmer_id', farmerId),
        supabase.from('purchases')
            .select('id, invoice_no, purchase_date, created_at, advance_adjusted')
            .eq('farmer_id', farmerId)
            .gt('advance_adjusted', 0)
    ]);

    if (entriesRes.error) throw entriesRes.error;
    if (purchasesRes.error) throw purchasesRes.error;

    return buildAdvanceLedger(entriesRes.data, purchasesRes.data);
}

// ---------- Add / delete ledger entries ----------
// entryType: 'given' | 'refund'
export async function addFarmerAdvanceEntry({ farmerId, entryType, amount, entryDate, paymentMethod, remarks }, userId) {
    const { data, error } = await supabase
        .from('farmer_advances')
        .insert([{
            farmer_id: farmerId,
            entry_type: entryType,
            amount,
            entry_date: entryDate,
            payment_method: paymentMethod,
            remarks: remarks || null,
            created_by: userId
        }])
        .select()
        .single();

    if (error) throw error;
    return data;
}

export async function deleteFarmerAdvanceEntry(id) {
    const { data, error } = await supabase
        .from('farmer_advances')
        .delete()
        .eq('id', id)
        .select();

    if (error) throw error;
    if (!data || data.length === 0) {
        throw new Error('কোনো সারি মুছা যায়নি — শুধু Admin/Manager মুছতে পারে (permission সমস্যা)।');
    }
}

// ---------- Dashboard: every farmer who currently holds an advance, with the amount ----------
// Returns { rows: [{ farmer_id, name, village, phone, balance }], total }, biggest balance first.
export async function getAdvanceOutstandingList() {
    const { data: balances, error } = await supabase
        .from('farmer_advance_balance')
        .select('farmer_id, balance')
        .gt('balance', 0);

    if (error) throw error;
    if (!balances.length) return { rows: [], total: 0 };

    const { data: farmers, error: farmersError } = await supabase
        .from('farmers')
        .select('id, name, village, phone')
        .in('id', balances.map(b => b.farmer_id));

    if (farmersError) throw farmersError;

    const farmerMap = new Map(farmers.map(f => [f.id, f]));
    const rows = balances
        .map(b => {
            const f = farmerMap.get(b.farmer_id) || {};
            return {
                farmer_id: b.farmer_id,
                name: f.name || 'Unknown Farmer',
                village: f.village || '',
                phone: f.phone || '',
                balance: round2(Number(b.balance))
            };
        })
        .sort((a, b) => b.balance - a.balance);

    const total = round2(rows.reduce((sum, r) => sum + r.balance, 0));
    return { rows, total };
}

// ---------- Advance overview page: every farmer who ever received an advance ----------
// Returns rows (biggest balance first) with given / returned / adjusted / balance per farmer.
export async function getAdvanceOverview() {
    const { data: balances, error } = await supabase
        .from('farmer_advance_balance')
        .select('*')
        .gt('total_given', 0);

    if (error) throw error;
    if (!balances.length) return [];

    const { data: farmers, error: farmersError } = await supabase
        .from('farmers')
        .select('id, name, village, phone')
        .in('id', balances.map(b => b.farmer_id));

    if (farmersError) throw farmersError;

    const farmerMap = new Map(farmers.map(f => [f.id, f]));

    return balances
        .map(b => {
            const f = farmerMap.get(b.farmer_id) || {};
            return {
                farmer_id: b.farmer_id,
                name: f.name || 'Unknown Farmer',
                village: f.village || '',
                phone: f.phone || '',
                total_given: round2(Number(b.total_given)),
                total_refunded: round2(Number(b.total_refunded)),
                total_adjusted: round2(Number(b.total_adjusted)),
                balance: round2(Number(b.balance))
            };
        })
        .sort((a, b) => (b.balance - a.balance) || a.name.localeCompare(b.name));
}
