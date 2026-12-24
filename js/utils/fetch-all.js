// Supabase returns at most 1000 rows per request. Without paging, a report that covers
// more than 1000 rows would silently leave the rest out. This helper keeps asking for
// the next page until everything has been fetched.
//
// `buildQuery` must return a FRESH query each time it is called, e.g.
//   fetchAllRows(() => supabase.from('purchases').select('*').order('id'))
// Always include a stable .order(...) (ending with 'id') so pages never overlap.
export async function fetchAllRows(buildQuery, pageSize = 1000) {
    const rows = [];

    for (let from = 0; ; from += pageSize) {
        const { data, error } = await buildQuery().range(from, from + pageSize - 1);
        if (error) throw error;

        rows.push(...data);
        if (data.length < pageSize) break;
    }

    return rows;
}
