// Adds a proper heading to printed reports:
//   business name + address + phone, report title, the filters used (period, variety...),
//   date/time the report was made and who made it - plus signature lines and a page footer.
// It is invisible on screen and only appears on paper / "Save as PDF" (see css/print.css).
//
// Usage on a page:
//   import { installPrintHeader } from './components/print-header.js';
//   const fillPrintHeader = installPrintHeader(() => ({ title: 'Purchase Report', lines: ['সময়: ...'] }));
//   printButton.addEventListener('click', () => { fillPrintHeader(); window.print(); });
import { getBusinessSettings } from '../services/settings-service.js';
import { getCurrentProfile } from '../layout.js';
import { formatDate, todayLocal } from '../utils/date-format.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function installPrintHeader(getInfo, { signatures = true } = {}) {
    const main = document.querySelector('main.page-content');

    const header = document.createElement('div');
    header.className = 'print-only print-header';
    main.prepend(header);

    if (signatures) {
        const sign = document.createElement('div');
        sign.className = 'print-only ph-signatures';
        sign.innerHTML = '<div class="ph-sign">প্রস্তুতকারী</div><div class="ph-sign">যাচাইকারী</div><div class="ph-sign">মালিক</div>';
        main.append(sign);
    }

    const footer = document.createElement('div');
    footer.className = 'print-only ph-footer';
    footer.textContent = 'Rice Trading ERP Pro';
    main.append(footer);

    // Printing must start synchronously, so the business details are loaded ahead of time
    let business = null;
    getBusinessSettings().then(s => { business = s; }).catch(() => {});

    function fill() {
        const info = getInfo();
        const profile = getCurrentProfile();
        const time = new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
        const contact = [business?.address, business?.phone ? `ফোন: ${business.phone}` : ''].filter(Boolean).join('  •  ');

        header.innerHTML = `
            <div class="ph-top">
                <div>
                    <div class="ph-name">${esc(business?.business_name || 'Rice Trading ERP Pro')}</div>
                    ${contact ? `<div class="ph-contact">${esc(contact)}</div>` : ''}
                </div>
                <div class="ph-generated">
                    <div>তৈরির তারিখ: ${formatDate(todayLocal())}, ${time}</div>
                    <div>প্রস্তুতকারী: ${esc(profile?.full_name || profile?.email || '-')}</div>
                </div>
            </div>
            <div class="ph-title">${esc(info.title)}</div>
            <div class="ph-filters">${(info.lines || []).map(l => `<span>${esc(l)}</span>`).join('')}</div>`;
    }

    // Covers printing from the browser menu as well as from the Print button
    window.addEventListener('beforeprint', fill);
    return fill;
}
