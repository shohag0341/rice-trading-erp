// Maund + KG weight entry helper.
//
// Lets the user type a weight as "Maund" and "KG" separately (e.g. 45 KG ->
// 1 Maund + 5 KG) while the rest of the app keeps working with ONE total-KG
// field exactly as before. The total is written into a hidden-style input
// (the original weight field) and an 'input' event is fired on it, so every
// existing calculation / validation / save routine keeps working unchanged.
//
// Usage:
//   const weightInputs = setupWeightInputs({
//       maundId: 'purchaseWeightMaund', kgId: 'purchaseWeightKgPart',
//       totalId: 'purchaseWeight',      hintId: 'purchaseWeightHint',
//       getKgPerMaund: () => KG_PER_MAUND
//   });
//   weightInputs.setTotalKg(45);   // fills Maund=1, KG=5 (used when editing)
//   weightInputs.refresh();        // re-sync total after a form.reset()

export function setupWeightInputs({ maundId, kgId, totalId, hintId, getKgPerMaund }) {
    const maundEl = document.getElementById(maundId);
    const kgEl = document.getElementById(kgId);
    const totalEl = document.getElementById(totalId);
    const hintEl = hintId ? document.getElementById(hintId) : null;

    const round2 = (n) => Math.round(n * 100) / 100;
    const kgPerMaund = () => Number(getKgPerMaund()) || 40;

    function computeTotalKg() {
        const m = Math.max(0, parseFloat(maundEl.value) || 0);
        const k = Math.max(0, parseFloat(kgEl.value) || 0);
        return round2(m * kgPerMaund() + k);
    }

    // Writes the combined total into the original weight field + the hint line.
    function render() {
        const total = computeTotalKg();
        totalEl.value = total > 0 ? String(total) : '';
        if (hintEl) hintEl.textContent = `মোট ওজন: ${total} KG`;
    }

    function onInput() {
        render();
        // Fire the event the existing live-calculation code is listening for.
        totalEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    // When the user leaves a field, tidy up: e.g. 0 Maund + 85 KG -> 2 Maund + 5 KG.
    function normalize() {
        const total = computeTotalKg();
        const kpm = kgPerMaund();
        const m = Math.floor(total / kpm + 1e-9);
        const k = round2(total - m * kpm);
        maundEl.value = m > 0 ? String(m) : '';
        kgEl.value = k > 0 ? String(k) : '';
        render();
    }

    maundEl.addEventListener('input', onInput);
    kgEl.addEventListener('input', onInput);
    maundEl.addEventListener('change', () => { normalize(); onInput(); });
    kgEl.addEventListener('change', () => { normalize(); onInput(); });

    return {
        // Fill both boxes from a stored total-KG value (used by the Edit modal).
        setTotalKg(totalKg) {
            const total = round2(Number(totalKg) || 0);
            const kpm = kgPerMaund();
            const m = Math.floor(total / kpm + 1e-9);
            const k = round2(total - m * kpm);
            maundEl.value = m > 0 ? String(m) : '';
            kgEl.value = k > 0 ? String(k) : '';
            render();
        },
        getTotalKg: computeTotalKg,
        refresh: render
    };
}
