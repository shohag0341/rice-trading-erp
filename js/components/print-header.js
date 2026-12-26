// Adds a proper heading to printed pages / "Save as PDF":
//   business name + address + phone, report title, the filters used (period, variety...),
//   date/time it was made and who made it - plus signature lines and a page footer.
// All of it is invisible on screen and appears only on paper / PDF (see css/print.css).
//
// Usage on a page:
//   import { installPrintHeader } from './components/print-header.js';
//   const printer = installPrintHeader(() => ({
//       title: 'Purchase Report — ক্রয় রিপোর্ট',          // big heading on the paper
//       lines: ['সময়: 01-12-26 থেকে 25-12-26'],          // filter lines under the heading
//       fileName: 'Purchase Report - 01-12-26 to 25-12-26' // suggested PDF file name (optional)
//   }));
//   printButton.addEventListener('click', () => printer.print());
//   pdfButton.addEventListener('click', () => printer.print({ pdfHint: true }));
import { getBusinessSettings } from '../services/settings-service.js';
import { getCurrentProfile } from '../layout.js';
import { formatDate, todayLocal } from '../utils/date-format.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const DEFAULT_SIGNATURES = ['প্রস্তুতকারী', 'যাচাইকারী', 'মালিক'];

// signatures: an array of labels for the signature lines, or false for none
export function installPrintHeader(getInfo, { signatures = DEFAULT_SIGNATURES } = {}) {
    const main = document.querySelector('main.page-content');

    const header = document.createElement('div');
    header.className = 'print-only print-header';
    main.prepend(header);

    if (signatures) {
        const sign = document.createElement('div');
        sign.className = 'print-only ph-signatures';
        sign.innerHTML = signatures.map(label => `<div class="ph-sign">${esc(label)}</div>`).join('');
        main.append(sign);
    }

    const footer = document.createElement('div');
    footer.className = 'print-only ph-footer';
    footer.textContent = 'Rice Trading ERP Pro';
    main.append(footer);

    // Printing must start synchronously, so the business details are loaded ahead of time
    let business = null;
    getBusinessSettings().then(s => { business = s; }).catch(() => {});

    // The browser suggests the page title as the PDF file name, so it is swapped while printing
    let originalTitle = null;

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

        if (originalTitle === null) originalTitle = document.title;
        document.title = String(info.fileName || info.title).replace(/[\\/:*?"<>|]/g, '-');
    }

    function hint(message) {
        const container = document.getElementById('toastContainer');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = 'toast success';
        toast.innerHTML = `<i class="fa-solid fa-circle-info"></i><span>${esc(message)}</span>`;
        container.appendChild(toast);
        setTimeout(() => toast.remove(), 4000);
    }

    // Covers printing from the browser menu as well as from the buttons
    window.addEventListener('beforeprint', fill);
    window.addEventListener('afterprint', () => {
        if (originalTitle !== null) { document.title = originalTitle; originalTitle = null; }
    });

    return {
        fill,
        // pdfHint: remind the user which option in the print screen saves a PDF
        print({ pdfHint = false } = {}) {
            fill();
            if (pdfHint) hint("প্রিন্ট স্ক্রিনে 'Save as PDF' বেছে নিয়ে PDF আইকনে চাপুন। ফাইলের নাম আগেই বসানো আছে।");
            window.print();
        }
    };
}
