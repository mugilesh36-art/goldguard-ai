/*
 * Clean interactive SVG charts for Admin Branch Reports & Loan Stages
 */
(function (global) {
  global.renderBranchBarChart = function (container, branches) {
    if (!container) return;
    if (!branches || branches.length === 0) {
      container.innerHTML = `<p class="muted">No branch data available.</p>`;
      return;
    }

    const width = 560;
    const height = 250;
    const padL = 44;
    const padR = 16;
    const padT = 22;
    const padB = 56;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const maxVal = Math.max(
      2,
      ...branches.map((b) => Math.max(b.total_loans, b.alerts))
    );

    const groupW = plotW / branches.length;
    const barW = Math.min(28, groupW * 0.28);

    let gridLines = "";
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      const val = Math.round(maxVal * (1 - i / 4));
      gridLines += `
        <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#E5EAF0" stroke-dasharray="3,3" />
        <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="#52647A">${val}</text>
      `;
    }

    let bars = "";
    branches.forEach((b, idx) => {
      const cx = padL + groupW * idx + groupW / 2;
      const hLoans = (b.total_loans / maxVal) * plotH;
      const hAlerts = (b.alerts / maxVal) * plotH;
      const yLoans = padT + plotH - hLoans;
      const yAlerts = padT + plotH - hAlerts;
      const label = b.branch.length > 16 ? b.branch.slice(0, 15) + "…" : b.branch;

      bars += `
        <g>
          <rect x="${cx - barW - 3}" y="${yLoans}" width="${barW}" height="${hLoans}" rx="4" fill="#0A2540">
            <title>${b.branch}: ${b.total_loans} Loans</title>
          </rect>
          <text x="${cx - barW / 2 - 3}" y="${yLoans - 5}" text-anchor="middle" font-size="11" font-weight="700" fill="#0A2540">${b.total_loans}</text>

          <rect x="${cx + 3}" y="${yAlerts}" width="${barW}" height="${hAlerts}" rx="4" fill="#C89B3C">
            <title>${b.branch}: ${b.alerts} Open Alerts</title>
          </rect>
          <text x="${cx + barW / 2 + 3}" y="${yAlerts - 5}" text-anchor="middle" font-size="11" font-weight="700" fill="#9A711A">${b.alerts}</text>

          <text x="${cx}" y="${height - 28}" text-anchor="middle" font-size="11" font-weight="600" fill="#142235">${label}</text>
        </g>
      `;
    });

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:auto;display:block;" role="img" aria-label="Branch loans and alerts bar chart">
        ${gridLines}
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#94A3B8" />
        ${bars}
        <g transform="translate(${padL}, ${height - 10})">
          <rect x="0" y="-9" width="12" height="10" rx="2" fill="#0A2540"></rect>
          <text x="16" y="0" font-size="11" fill="#142235" font-weight="600">Total Loans</text>
          <rect x="110" y="-9" width="12" height="10" rx="2" fill="#C89B3C"></rect>
          <text x="126" y="0" font-size="11" fill="#142235" font-weight="600">Open Alerts</text>
        </g>
      </svg>
    `;
  };

  global.renderStageDonutChart = function (container, stageCounts) {
    if (!container) return;
    const entries = Object.entries(stageCounts || {});
    const total = entries.reduce((acc, [, v]) => acc + v, 0);
    if (!total) {
      container.innerHTML = `<p class="muted">No loans recorded yet.</p>`;
      return;
    }

    const palette = {
      "Loan Approved": "#0F7B4C",
      "Customer Approval": "#C89B3C",
      "Gold Verified": "#1D4ED8",
      "Application Received": "#64748B",
      "Rejected by Customer": "#B91C1C",
      "Flagged for Review": "#DC2626",
    };

    const r = 56;
    const circ = 2 * Math.PI * r;
    let offset = 0;
    let slices = "";
    let legend = "";

    entries.forEach(([label, count]) => {
      const frac = count / total;
      const len = frac * circ;
      const color = palette[label] || "#0A2540";
      slices += `
        <circle cx="80" cy="80" r="${r}" fill="none" stroke="${color}" stroke-width="22"
          stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}"
          transform="rotate(-90 80 80)">
          <title>${label}: ${count}</title>
        </circle>
      `;
      offset += len;
      legend += `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.88rem;margin-bottom:6px;">
          <span style="display:flex;align-items:center;gap:7px;">
            <span style="width:11px;height:11px;border-radius:3px;background:${color};display:inline-block;"></span>
            <span>${label}</span>
          </span>
          <strong>${count}</strong>
        </div>
      `;
    });

    container.innerHTML = `
      <div style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;">
        <svg width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="Loan stage donut chart">
          ${slices}
          <text x="80" y="76" text-anchor="middle" font-size="22" font-weight="800" fill="#0A2540">${total}</text>
          <text x="80" y="95" text-anchor="middle" font-size="11" fill="#52647A">Total Loans</text>
        </svg>
        <div style="flex:1;min-width:170px;">${legend}</div>
      </div>
    `;
  };
})(window);
