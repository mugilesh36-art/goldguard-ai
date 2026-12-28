(function () {
  const state = {
    user: null,
    selectedLoginRole: "customer",
    customerData: null,
    staffData: null,
    adminData: null,
    activeCustTab: "loans",
    activeStaffTab: "pending",
    activeAdminTab: "overview",
  };

  // ---------------- Utilities ----------------
  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtMoney(num) {
    const n = Number(num || 0);
    return "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  }

  function showToast(msg, type = "info") {
    const box = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function statusClass(label) {
    const s = String(label || "").toLowerCase();
    if (s.includes("approved") || s.includes("resolved") || s.includes("in vault")) return "status-approved";
    if (s.includes("reject") || s.includes("flag") || s.includes("critical") || s.includes("high") || s.includes("open") || s.includes("missing")) return "status-danger";
    if (s.includes("customer approval") || s.includes("investigating") || s.includes("under review") || s.includes("pending")) return "status-pending";
    return "status-info";
  }

  // ---------------- View & Nav Routing ----------------
  function updateHeader() {
    const guestEl = document.getElementById("navAuthGuest");
    const userEl = document.getElementById("navAuthUser");
    if (state.user) {
      guestEl.classList.add("hidden");
      userEl.classList.remove("hidden");
      document.getElementById("navUserChip").textContent = `${state.user.full_name} (${state.user.role.toUpperCase()})`;
    } else {
      guestEl.classList.remove("hidden");
      userEl.classList.add("hidden");
    }
  }

  function showView(viewId) {
    ["landingView", "customerDashboardView", "staffDashboardView", "adminDashboardView"].forEach((id) => {
      document.getElementById(id).classList.toggle("hidden", id !== viewId);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openDashboardForRole() {
    if (!state.user) {
      showView("landingView");
      return;
    }
    if (state.user.role === "customer") {
      showView("customerDashboardView");
      loadCustomerDashboard();
    } else if (state.user.role === "staff") {
      showView("staffDashboardView");
      loadStaffDashboard();
    } else if (state.user.role === "admin") {
      showView("adminDashboardView");
      loadAdminDashboard();
    }
  }

  // ---------------- Notifications Drawer ----------------
  function renderNotificationsDrawer(notifs) {
    const list = notifs || [];
    const unread = list.filter((n) => !n.is_read).length;
    document.getElementById("navNotifCount").textContent = unread;

    const body = document.getElementById("notifDrawerBody");
    if (!list.length) {
      body.innerHTML = `<p class="muted">No notifications yet.</p>`;
      return;
    }
    body.innerHTML = list
      .map(
        (n) => `
      <div class="notif-item ${n.is_read ? "" : "unread"} type-${esc(n.notif_type)}">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
          <strong style="color:var(--navy);font-size:0.95rem;">${esc(n.title)}</strong>
          ${n.is_read ? "" : `<button class="btn btn-sm btn-outline" data-mark-read="${n.id}" style="padding:3px 8px;font-size:0.75rem;">Mark Read</button>`}
        </div>
        <p style="margin:6px 0;font-size:0.9rem;">${esc(n.message)}</p>
        <span class="muted" style="font-size:0.78rem;">${esc(n.created_at)}</span>
      </div>`
      )
      .join("");

    body.querySelectorAll("[data-mark-read]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await api(`/api/notifications/${btn.dataset.markRead}/read`, { method: "POST" });
        openDashboardForRole();
      });
    });
  }

  // ---------------- Digital Gold Certificate & QR Modal ----------------
  function showCertificateModal(item, customerName) {
    const modalTitle = document.getElementById("genericModalTitle");
    const modalBody = document.getElementById("genericModalBody");
    modalTitle.textContent = "Digital Gold Certificate & QR Code";

    const qrText = item.qr_payload || JSON.stringify({
      cert: item.certificate_number,
      jewellery: item.jewellery_code,
      weight_g: item.weight_grams,
      purity: item.purity_karat,
      hallmark: item.hallmark_tag,
    });

    modalBody.innerHTML = `
      <div class="certificate-frame">
        <div class="cert-header">
          <div>
            <span class="demo-pill">GOLDGUARD AI VERIFIED</span>
            <h2 style="margin:6px 0 2px;color:var(--navy);">Digital Gold Deposit Certificate</h2>
            <p class="muted" style="font-size:0.9rem;">Certificate No: <strong>${esc(item.certificate_number)}</strong></p>
          </div>
          <div style="text-align:right;">
            <strong style="color:var(--navy);">Loan ${esc(item.loan_code)}</strong>
            <div class="status-pill ${statusClass(item.vault_status)}" style="margin-top:4px;">${esc(item.vault_status)}</div>
          </div>
        </div>

        <div class="cert-grid">
          <div>
            <div class="meta-row"><span>Customer Name</span><strong>${esc(customerName || item.customer_name || "")}</strong></div>
            <div class="meta-row"><span>Jewellery ID</span><strong>${esc(item.jewellery_code)}</strong></div>
            <div class="meta-row"><span>Item Description</span><strong>${esc(item.item_name)}</strong></div>
            <div class="meta-row"><span>Gross Weight</span><strong>${esc(item.weight_grams)} g</strong></div>
            <div class="meta-row"><span>Purity</span><strong>${esc(item.purity_karat)}</strong></div>
            <div class="meta-row"><span>Hallmark Tag</span><strong>${esc(item.hallmark_tag)}</strong></div>
            <div class="meta-row"><span>Estimated Value</span><strong>${fmtMoney(item.estimated_value)}</strong></div>
            <div class="meta-row"><span>Verified Timestamp</span><strong>${esc(item.verified_at || item.created_at)}</strong></div>
          </div>
          <div class="cert-qr-box">
            <canvas id="certQrCanvas"></canvas>
            <p style="margin:8px 0 0;font-size:0.82rem;color:var(--muted);">Scan QR to inspect certificate metadata</p>
            <img src="${esc(item.photo_path || "")}" alt="${esc(item.item_name)}" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin-top:10px;border:1px solid var(--border);" />
          </div>
        </div>

        <p class="muted" style="font-size:0.8rem;margin-top:14px;">
          Prototype Certificate: Generated by GoldGuard AI demo system for customer transparency and anti-substitution tracking.
        </p>
      </div>
      <div class="no-print" style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;">
        <button type="button" class="btn btn-outline" id="downloadQrBtn">Download QR PNG</button>
        <button type="button" class="btn btn-primary" id="printCertBtn">Print / Save Certificate</button>
      </div>
    `;

    openModal("genericModal");
    const canvas = document.getElementById("certQrCanvas");
    window.renderQRCodeCanvas(canvas, qrText, 170);

    document.getElementById("printCertBtn").addEventListener("click", () => window.print());
    document.getElementById("downloadQrBtn").addEventListener("click", () => {
      const link = document.createElement("a");
      link.download = `${item.certificate_number}.png`;
      link.href = canvas.toDataURL("image/png");
      link.click();
    });
  }

  // ---------------- Customer Dashboard ----------------
  function renderFourStageTracker(stage) {
    const stages = [
      { key: "Application Received", label: window.t("stage1") },
      { key: "Gold Verified", label: window.t("stage2") },
      { key: "Customer Approval", label: window.t("stage3") },
      { key: "Loan Approved", label: window.t("stage4") },
    ];

    const rejected = stage === "Rejected by Customer" || stage === "Flagged for Review";
    const order = ["Application Received", "Gold Verified", "Customer Approval", "Loan Approved"];
    const idx = order.indexOf(stage);

    return `
      <div class="tracker-4">
        ${stages
          .map((st, i) => {
            let cls = "";
            if (rejected && i >= 2) cls = "blocked";
            else if (idx === 3 || i < idx) cls = "done";
            else if (i === idx) cls = "current";
            return `
              <div class="tracker-step ${cls}">
                <span class="tracker-step-num">${cls === "done" ? "✓" : i + 1}</span>
                <span class="tracker-step-label">${esc(st.label)}</span>
              </div>`;
          })
          .join("")}
      </div>
    `;
  }

  async function loadCustomerDashboard() {
    try {
      const data = await api("/api/customer/dashboard");
      state.customerData = data;
      document.getElementById("custWelcomeTitle").textContent = `Welcome, ${data.user.full_name}`;
      renderNotificationsDrawer(data.notifications);

      const pendingCount = data.loans.filter((l) => l.stage === "Customer Approval" || l.stage === "Gold Verified").length;
      const totalValue = data.jewellery.reduce((s, j) => s + Number(j.estimated_value || 0), 0);

      document.getElementById("custKpiGrid").innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">My Gold Loans</div>
          <div class="kpi-value">${data.loans.length}</div>
          <div class="kpi-sub">Active &amp; historical applications</div>
        </div>
        <div class="kpi-card gold-accent">
          <div class="kpi-label">Awaiting Your Approval</div>
          <div class="kpi-value">${pendingCount}</div>
          <div class="kpi-sub">Locked until you confirm OTP</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">My Jewellery Records</div>
          <div class="kpi-value">${data.jewellery.length}</div>
          <div class="kpi-sub">Estimated value ${fmtMoney(totalValue)}</div>
        </div>
        <div class="kpi-card ${data.complaints.some((c) => c.status !== "Resolved") ? "alert-accent" : ""}">
          <div class="kpi-label">Reported Problems</div>
          <div class="kpi-value">${data.complaints.length}</div>
          <div class="kpi-sub">Admin fraud desk tickets</div>
        </div>
      `;

      renderCustomerTabs();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderCustomerTabs() {
    const data = state.customerData;
    if (!data) return;

    const tabs = {
      loans: "custTabLoans",
      jewellery: "custTabJewellery",
      activity: "custTabActivity",
      help: "custTabHelp",
    };
    Object.entries(tabs).forEach(([k, id]) => {
      document.getElementById(id).classList.toggle("hidden", state.activeCustTab !== k);
    });
    document.querySelectorAll("[data-cust-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.custTab === state.activeCustTab);
    });

    // 1. Loans & Customer Protection Flow
    const loansEl = document.getElementById("custTabLoans");
    if (!data.loans.length) {
      loansEl.innerHTML = `<div class="panel-card"><p class="muted">No gold loan applications found.</p></div>`;
    } else {
      loansEl.innerHTML = data.loans
        .map((loan) => {
          const matchingOtp = data.pending_otps.find((o) => o.loan_id === loan.id);
          const canApproveOrReject = loan.stage === "Gold Verified" || loan.stage === "Customer Approval";

          let protectionHtml = "";
          if (canApproveOrReject) {
            const faceOk = Boolean(loan.face_verified);
            protectionHtml = `
              <div class="otp-box">
                <h4 style="margin:0 0 8px;color:var(--navy);">Customer Protection Checkpoint: Face ID + OTP Consent Required</h4>
                <div class="faceid-box">
                  <div>
                    <strong style="color:var(--navy);">Step 1: Face ID Biometric Check (Demo)</strong>
                    <div class="muted" style="font-size:0.86rem;">
                      ${
                        faceOk
                          ? `Verified (${esc(loan.face_match_score || 98.4)}% biometric match)`
                          : "Confirm your face before approving this loan."
                      }
                    </div>
                  </div>
                  <div>
                    ${
                      faceOk
                        ? `<span class="status-pill status-approved">✅ Face ID Verified</span>`
                        : `<button type="button" class="btn btn-gold btn-sm" data-verify-face="${loan.id}">Verify Face ID</button>`
                    }
                  </div>
                </div>
                <p style="margin:0 0 12px;font-size:0.94rem;">
                  Verify your identity (enter your ID last 4 digits: <strong>${esc(data.user.id_last4)}</strong> for demo) to receive a simulated OTP, then choose Approve or Reject.
                </p>
                ${
                  matchingOtp
                    ? `<div class="sim-otp-banner">
                         <span>Simulated SMS OTP for ${esc(loan.loan_code)}:</span>
                         <span class="sim-otp-code">${esc(matchingOtp.otp_code)}</span>
                       </div>`
                    : ""
                }
                <div class="form-grid-2">
                  <div>
                    <label style="font-weight:700;font-size:0.88rem;display:block;margin-bottom:4px;">Step 2: Verify Identity (Last 4 Digits)</label>
                    <div style="display:flex;gap:8px;">
                      <input type="text" maxlength="4" placeholder="e.g. ${esc(data.user.id_last4)}" id="idCheck_${loan.id}" style="padding:9px 11px;border:1.5px solid var(--border);border-radius:8px;width:130px;" />
                      <button type="button" class="btn btn-outline btn-sm" data-req-otp="${loan.id}">Send Simulated OTP</button>
                    </div>
                  </div>
                  <div>
                    <label style="font-weight:700;font-size:0.88rem;display:block;margin-bottom:4px;">Step 3: Enter 6-Digit OTP &amp; Decide</label>
                    <div style="display:flex;gap:8px;flex-wrap:wrap;">
                      <input type="text" maxlength="6" placeholder="6-digit OTP" value="${matchingOtp ? esc(matchingOtp.otp_code) : ""}" id="otpInput_${loan.id}" style="padding:9px 11px;border:1.5px solid var(--border);border-radius:8px;width:130px;" />
                      <button type="button" class="btn btn-success btn-sm" data-approve-loan="${loan.id}">Approve Loan</button>
                      <button type="button" class="btn btn-danger btn-sm" data-reject-loan="${loan.id}">Reject Unauthorized Request</button>
                    </div>
                  </div>
                </div>
              </div>
            `;
          }

          return `
            <div class="loan-card">
              <div class="loan-card-top">
                <div>
                  <span class="loan-code">${esc(loan.loan_code)}</span>
                  <span class="muted" style="margin-left:10px;">Branch: <strong>${esc(loan.branch)}</strong></span>
                  <div class="muted" style="font-size:0.9rem;margin-top:4px;">
                    Amount: <strong>${fmtMoney(loan.requested_amount)}</strong> &bull;
                    Interest: ${esc(loan.interest_rate)}% &bull;
                    Tenure: ${esc(loan.tenure_months)} months &bull;
                    Handled by: ${esc(loan.staff_name)}
                  </div>
                </div>
                <span class="status-pill ${statusClass(loan.stage)}">${esc(loan.stage)}</span>
              </div>
              ${renderFourStageTracker(loan.stage)}
              ${protectionHtml}
            </div>
          `;
        })
        .join("");

      loansEl.querySelectorAll("[data-verify-face]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const loan = data.loans.find((l) => String(l.id) === btn.dataset.verifyFace);
          if (loan) openFaceIdModal(loan);
        });
      });

      loansEl.querySelectorAll("[data-req-otp]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const lid = btn.dataset.reqOtp;
          const idLast4 = document.getElementById(`idCheck_${lid}`).value.trim();
          try {
            const res = await api(`/api/customer/loans/${lid}/request-otp`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id_last4: idLast4 }),
            });
            showToast(res.message, "success");
            await loadCustomerDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      loansEl.querySelectorAll("[data-approve-loan]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const lid = btn.dataset.approveLoan;
          const otp = document.getElementById(`otpInput_${lid}`).value.trim();
          try {
            await api(`/api/customer/loans/${lid}/approve`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ otp_code: otp }),
            });
            showToast("Loan approved securely with OTP verification!", "success");
            await loadCustomerDashboard();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });

      loansEl.querySelectorAll("[data-reject-loan]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const lid = btn.dataset.rejectLoan;
          openRejectLoanModal(lid);
        });
      });
    }

    // 2. My Jewellery Records
    const jewEl = document.getElementById("custTabJewellery");
    if (!data.jewellery.length) {
      jewEl.innerHTML = `<div class="panel-card"><p class="muted">No jewellery records deposited yet.</p></div>`;
    } else {
      jewEl.innerHTML = `<div class="jewellery-grid">` +
        data.jewellery
          .map(
            (j) => `
          <div class="jewellery-card">
            <img class="jewellery-photo" src="${esc(j.photo_path)}" alt="${esc(j.item_name)}" />
            <div class="jewellery-body">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="color:var(--navy);font-size:1.05rem;">${esc(j.item_name)}</strong>
                <span class="status-pill ${statusClass(j.vault_status)}">${esc(j.vault_status)}</span>
              </div>
              <div class="meta-row"><span>Loan / ID</span><strong>${esc(j.loan_code)} / ${esc(j.jewellery_code)}</strong></div>
              <div class="meta-row"><span>Weight &amp; Purity</span><strong>${esc(j.weight_grams)} g (${esc(j.purity_karat)})</strong></div>
              <div class="meta-row"><span>Estimated Value</span><strong>${fmtMoney(j.estimated_value)}</strong></div>
              <div class="meta-row"><span>Hallmark Tag</span><strong>${esc(j.hallmark_tag)}</strong></div>
              <button type="button" class="btn btn-primary btn-sm" style="margin-top:auto;" data-view-cert="${j.id}">
                View QR &amp; Digital Gold Certificate
              </button>
            </div>
          </div>`
          )
          .join("") +
        `</div>`;

      jewEl.querySelectorAll("[data-view-cert]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const item = data.jewellery.find((x) => String(x.id) === btn.dataset.viewCert);
          if (item) showCertificateModal(item, data.user.full_name);
        });
      });
    }

    // 3. Recent Activity & Notifications
    const actEl = document.getElementById("custTabActivity");
    actEl.innerHTML = `
      <div class="grid-2">
        <div class="panel-card">
          <h3 class="panel-title">Recent Account Activity</h3>
          ${
            data.recent_activity.length
              ? data.recent_activity
                  .map(
                    (a) => `
                <div style="padding:10px 0;border-bottom:1px solid var(--border);">
                  <div style="display:flex;justify-content:space-between;">
                    <strong style="color:var(--navy);font-size:0.92rem;">${esc(a.action)}</strong>
                    <span class="muted" style="font-size:0.8rem;">${esc(a.created_at)}</span>
                  </div>
                  <p style="margin:4px 0 0;font-size:0.9rem;">${esc(a.details)}</p>
                </div>`
                  )
                  .join("")
              : `<p class="muted">No recent activity.</p>`
          }
        </div>
        <div class="panel-card">
          <h3 class="panel-title">My Notifications &amp; Complaints</h3>
          ${data.notifications
            .slice(0, 6)
            .map(
              (n) => `
            <div class="notif-item type-${esc(n.notif_type)}" style="margin-bottom:10px;">
              <strong>${esc(n.title)}</strong>
              <p style="margin:4px 0;font-size:0.88rem;">${esc(n.message)}</p>
              <span class="muted" style="font-size:0.78rem;">${esc(n.created_at)}</span>
            </div>`
            )
            .join("")}
          <h4 style="margin:18px 0 8px;color:var(--navy);">Submitted Problem Reports</h4>
          ${
            data.complaints.length
              ? data.complaints
                  .map(
                    (c) => `
                <div style="padding:10px;background:var(--bg-alt);border-radius:8px;margin-bottom:8px;">
                  <div style="display:flex;justify-content:space-between;">
                    <strong>${esc(c.ticket_code)} (${esc(c.category)})</strong>
                    <span class="status-pill ${statusClass(c.status)}">${esc(c.status)}</span>
                  </div>
                  <p style="margin:4px 0;font-size:0.88rem;">${esc(c.description)}</p>
                  ${c.admin_response ? `<p style="margin:4px 0 0;font-size:0.86rem;color:var(--success);"><strong>Admin:</strong> ${esc(c.admin_response)}</p>` : ""}
                </div>`
                  )
                  .join("")
              : `<p class="muted">No complaints submitted.</p>`
          }
        </div>
      </div>
    `;

    // 4. Help Tab
    document.getElementById("custTabHelp").innerHTML = `
      <div class="panel-card">
        <h3 class="panel-title">Customer Quick Help &amp; Protection Guide</h3>
        <ol class="guide-list">
          <li><strong>Review your loan details</strong> carefully before entering any OTP.</li>
          <li><strong>Verify identity</strong> with your ID's last 4 digits (Demo value for you: <code>${esc(data.user.id_last4)}</code>) to trigger a simulated OTP.</li>
          <li><strong>Never approve unknown loans:</strong> If someone at a branch applied without asking you, click <strong>Reject Unauthorized Request</strong> or <strong>Report a Problem</strong>.</li>
          <li><strong>Check your jewellery photo &amp; weight</strong> under <em>My Jewellery Records</em> and download your Digital Gold Certificate QR.</li>
        </ol>
        <div class="contact-box">
          <h4>Need Assistance?</h4>
          <p><strong>Prototype Support Helpline:</strong> 1800-000-4653 &bull; <strong>Email:</strong> support@goldguard-demo.local</p>
        </div>
      </div>
    `;
  }

  let activeFaceStream = null;
  function stopFaceCamera() {
    if (activeFaceStream) {
      activeFaceStream.getTracks().forEach((t) => t.stop());
      activeFaceStream = null;
    }
  }

  function openFaceIdModal(loan) {
    stopFaceCamera();
    document.getElementById("genericModalTitle").textContent = `Face ID Verification — ${loan.loan_code}`;
    document.getElementById("genericModalBody").innerHTML = `
      <p style="margin-top:0;">
        <strong>Simulated Biometric Demo:</strong> Align your face inside the gold frame or use the one-click Demo Face Scan to verify your identity for <strong>${fmtMoney(loan.requested_amount)}</strong>.
      </p>
      <div class="faceid-scanner">
        <video id="faceVideoPreview" class="faceid-video hidden" autoplay playsinline muted></video>
        <div id="facePlaceholder" style="text-align:center;color:#E5ECF4;padding:20px;">
          <div style="font-size:3rem;margin-bottom:6px;">🪪</div>
          <div style="font-weight:700;">Face ID Ready</div>
          <div style="font-size:0.82rem;color:#A9BAD0;">Start live camera or run Demo Face Scan</div>
        </div>
        <div class="faceid-ring"></div>
        <div class="faceid-scan-line"></div>
      </div>
      <div id="faceStatusMsg" class="muted" style="text-align:center;margin-bottom:14px;">Waiting for biometric scan...</div>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
        <button type="button" class="btn btn-outline btn-sm" id="startFaceCamBtn">Start Live Camera</button>
        <button type="button" class="btn btn-primary btn-sm" id="captureFaceBtn" disabled>Capture &amp; Verify Face</button>
        <button type="button" class="btn btn-gold btn-sm" id="demoFaceScanBtn">Use Demo Face Scan</button>
        <button type="button" class="btn btn-danger-outline btn-sm" id="simFaceMismatchBtn">Test Face Mismatch Alert</button>
      </div>
    `;
    openModal("genericModal");

    const videoEl = document.getElementById("faceVideoPreview");
    const placeholderEl = document.getElementById("facePlaceholder");
    const statusEl = document.getElementById("faceStatusMsg");
    const captureBtn = document.getElementById("captureFaceBtn");

    const startFrontCam = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        statusEl.textContent = "Front camera API not available in this browser — use Demo Face Scan.";
        return;
      }
      try {
        activeFaceStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
        videoEl.srcObject = activeFaceStream;
        videoEl.classList.remove("hidden");
        placeholderEl.classList.add("hidden");
        captureBtn.disabled = false;
        statusEl.textContent = "Front camera active. Look at the frame and click 'Capture & Verify Face'.";
      } catch (err) {
        statusEl.textContent = "Camera permission unavailable (" + err.message + "). Use Demo Face Scan instead.";
      }
    };

    document.getElementById("startFaceCamBtn").addEventListener("click", startFrontCam);
    startFrontCam();

    async function submitFaceCheck(method, mismatch = false) {
      statusEl.textContent = "Analyzing facial landmarks & liveness (Demo)...";
      try {
        const res = await api(`/api/customer/loans/${loan.id}/verify-face`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ capture_method: method, simulate_mismatch: mismatch }),
        });
        stopFaceCamera();
        closeModal("genericModal");
        showToast(res.message, "success");
        loadCustomerDashboard();
      } catch (err) {
        stopFaceCamera();
        closeModal("genericModal");
        showToast(err.message, "error");
        loadCustomerDashboard();
      }
    }

    captureBtn.addEventListener("click", () => submitFaceCheck("webcam", false));
    document.getElementById("demoFaceScanBtn").addEventListener("click", () => submitFaceCheck("demo_scan", false));
    document.getElementById("simFaceMismatchBtn").addEventListener("click", () => submitFaceCheck("demo_mismatch_test", true));
  }

  function openRejectLoanModal(loanId) {
    document.getElementById("genericModalTitle").textContent = "Reject Unauthorized Loan Request";
    document.getElementById("genericModalBody").innerHTML = `
      <p>Rejecting this loan immediately blocks disbursement, files a security report, and notifies the Bank Administrator.</p>
      <form id="rejectLoanForm">
        <div class="form-group">
          <label for="rejectReasonInput">Reason for Rejection</label>
          <textarea id="rejectReasonInput" rows="3" required placeholder="e.g. I did not request this loan or the jewellery weight does not match.">I did not authorize this gold loan request.</textarea>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" data-close-modal="genericModal">Cancel</button>
          <button type="submit" class="btn btn-danger">Confirm Reject &amp; Alert Admin</button>
        </div>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("rejectLoanForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const reason = document.getElementById("rejectReasonInput").value.trim();
      try {
        const res = await api(`/api/customer/loans/${loanId}/reject`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        });
        closeModal("genericModal");
        showToast(`Loan blocked and escalated (${res.ticket_code}). Bank Admin notified.`, "success");
        loadCustomerDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  function openReportProblemModal() {
    const loans = (state.customerData && state.customerData.loans) || [];
    document.getElementById("genericModalTitle").textContent = "Report a Problem to Bank Administrator";
    document.getElementById("genericModalBody").innerHTML = `
      <form id="reportProblemForm">
        <div class="form-group">
          <label for="cmpCategory">Problem Category</label>
          <select id="cmpCategory" required>
            <option value="Unauthorized Loan Request">Unauthorized Loan Request</option>
            <option value="Jewellery Weight / Purity Mismatch">Jewellery Weight / Purity Mismatch</option>
            <option value="Suspicious Staff Behaviour">Suspicious Staff Behaviour</option>
            <option value="Missing Gold / Vault Concern">Missing Gold / Vault Concern</option>
            <option value="Other Help">Other Help</option>
          </select>
        </div>
        <div class="form-group">
          <label for="cmpLoanId">Related Loan (Optional)</label>
          <select id="cmpLoanId">
            <option value="">-- Not specific to one loan --</option>
            ${loans.map((l) => `<option value="${l.id}">${esc(l.loan_code)} (${fmtMoney(l.requested_amount)})</option>`).join("")}
          </select>
        </div>
        <div class="form-group">
          <label for="cmpDesc">Describe What Happened</label>
          <textarea id="cmpDesc" rows="4" required minlength="8" placeholder="Explain the issue in simple words..."></textarea>
        </div>
        <div class="form-error hidden" id="cmpError"></div>
        <button type="submit" class="btn btn-danger btn-block">Submit Report to Bank Admin</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("reportProblemForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("cmpError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/customer/complaints", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            category: document.getElementById("cmpCategory").value,
            loan_id: document.getElementById("cmpLoanId").value || null,
            description: document.getElementById("cmpDesc").value.trim(),
          }),
        });
        closeModal("genericModal");
        showToast(`Problem reported (${res.ticket_code}). Admin has been notified.`, "success");
        loadCustomerDashboard();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });
  }

  // ---------------- Bank Staff Dashboard ----------------
  async function loadStaffDashboard() {
    try {
      const data = await api("/api/staff/dashboard");
      state.staffData = data;
      document.getElementById("staffWelcomeTitle").textContent = `Staff Portal — ${data.user.full_name} (${data.user.branch})`;
      renderNotificationsDrawer(data.notifications);

      const awaitingGold = data.loans.filter((l) => l.stage === "Application Received").length;
      const awaitingCust = data.loans.filter((l) => l.stage === "Customer Approval" || l.stage === "Gold Verified").length;
      const approved = data.loans.filter((l) => l.stage === "Loan Approved").length;

      document.getElementById("staffKpiGrid").innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Registered Customers</div>
          <div class="kpi-value">${data.customers.length}</div>
          <div class="kpi-sub">Active demo profiles</div>
        </div>
        <div class="kpi-card gold-accent">
          <div class="kpi-label">Needs Gold Verification</div>
          <div class="kpi-value">${awaitingGold}</div>
          <div class="kpi-sub">Upload photo &amp; issue QR</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pending Customer OTP</div>
          <div class="kpi-value">${awaitingCust}</div>
          <div class="kpi-sub">Locked awaiting consent</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Approved Loans</div>
          <div class="kpi-value">${approved}</div>
          <div class="kpi-sub">Customer-verified releases</div>
        </div>
      `;

      renderStaffTabs();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderStaffTabs() {
    const data = state.staffData;
    if (!data) return;

    const tabs = { pending: "staffTabPending", verify: "staffTabVerify", customers: "staffTabCustomers" };
    Object.entries(tabs).forEach(([k, id]) => {
      document.getElementById(id).classList.toggle("hidden", state.activeStaffTab !== k);
    });
    document.querySelectorAll("[data-staff-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.staffTab === state.activeStaffTab);
    });

    // 1. Loan Requests & Pending Approvals
    const pendEl = document.getElementById("staffTabPending");
    pendEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Loan Code</th>
              <th>Customer</th>
              <th>Branch</th>
              <th>Amount</th>
              <th>Current Stage</th>
              <th>Customer Consent</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${data.loans
              .map(
                (l) => `
              <tr>
                <td><strong>${esc(l.loan_code)}</strong><div class="muted" style="font-size:0.8rem;">${esc(l.purpose)}</div></td>
                <td>${esc(l.customer_name)}<div class="muted" style="font-size:0.8rem;">${esc(l.customer_phone)}</div></td>
                <td>${esc(l.branch)}</td>
                <td><strong>${fmtMoney(l.requested_amount)}</strong><div class="muted" style="font-size:0.8rem;">${l.tenure_months}m @ ${l.interest_rate}%</div></td>
                <td><span class="status-pill ${statusClass(l.stage)}">${esc(l.stage)}</span></td>
                <td>${l.customer_approved ? "✅ Approved" : l.customer_rejected ? "⛔ Rejected" : "⏳ Waiting OTP"}</td>
                <td style="white-space:nowrap;">
                  ${
                    l.stage === "Application Received"
                      ? `<button class="btn btn-gold btn-sm" data-goto-verify="${l.id}">Verify Gold &amp; QR</button>`
                      : !l.customer_approved
                      ? `<button class="btn btn-outline btn-sm" data-test-bypass="${l.id}" title="Verify security lock">Test Approval Lock</button>`
                      : `<span class="muted">Complete</span>`
                  }
                </td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    pendEl.querySelectorAll("[data-goto-verify]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeStaffTab = "verify";
        renderStaffTabs();
        const sel = document.getElementById("verifyLoanSelect");
        if (sel) sel.value = btn.dataset.gotoVerify;
      });
    });

    pendEl.querySelectorAll("[data-test-bypass]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api(`/api/staff/loans/${btn.dataset.testBypass}/attempt-bypass`, { method: "POST" });
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    // 2. Gold Verification & QR Generation Form + Records
    const verifyLoans = data.loans.filter((l) => l.stage === "Application Received" || l.stage === "Gold Verified");
    const verEl = document.getElementById("staffTabVerify");
    verEl.innerHTML = `
      <div class="grid-2">
        <div class="panel-card">
          <h3 class="panel-title">Verify Deposited Jewellery &amp; Generate QR Certificate</h3>
          <form id="verifyGoldForm" enctype="multipart/form-data">
            <div class="form-group">
              <label for="verifyLoanSelect">Select Loan Application</label>
              <select id="verifyLoanSelect" name="loan_id" required>
                ${
                  verifyLoans.length
                    ? verifyLoans.map((l) => `<option value="${l.id}">${esc(l.loan_code)} — ${esc(l.customer_name)} (${fmtMoney(l.requested_amount)})</option>`).join("")
                    : `<option value="">All loans already verified — create a new loan request first</option>`
                }
              </select>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="jItemName">Jewellery Description</label>
                <input type="text" id="jItemName" name="item_name" required placeholder="e.g. 22K Gold Haram Necklace" />
              </div>
              <div class="form-group">
                <label for="jCategory">Category</label>
                <select id="jCategory" name="category">
                  <option value="Necklace">Necklace</option>
                  <option value="Bangles">Bangles</option>
                  <option value="Chain">Chain</option>
                  <option value="Ring">Ring</option>
                  <option value="Coins">Gold Coins</option>
                </select>
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="jWeight">Gold Weight (grams)</label>
                <input type="number" id="jWeight" name="weight_grams" step="0.01" min="0.5" required placeholder="e.g. 28.5" />
              </div>
              <div class="form-group">
                <label for="jPurity">Purity (Karat)</label>
                <select id="jPurity" name="purity_karat" required>
                  <option value="22K">22K (916 Hallmarked)</option>
                  <option value="24K">24K (999 Fine Gold)</option>
                  <option value="18K">18K (750 Gold)</option>
                </select>
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="jValue">Estimated Value (₹)</label>
                <input type="number" id="jValue" name="estimated_value" step="100" min="1000" required placeholder="e.g. 195000" />
              </div>
              <div class="form-group">
                <label for="jHallmark">Hallmark / HUID Tag</label>
                <input type="text" id="jHallmark" name="hallmark_tag" required placeholder="e.g. HUID-8842" />
              </div>
            </div>
            <div class="form-grid-2">
              <div class="form-group">
                <label for="jVaultStatus">Vault Custody Status</label>
                <select id="jVaultStatus" name="vault_status">
                  <option value="In Vault">In Vault (Sealed)</option>
                  <option value="Pending Seal">Pending Seal</option>
                  <option value="Missing / Discrepancy">Missing / Discrepancy (Test AI Alert)</option>
                </select>
              </div>
              <div class="form-group">
                <label for="jPhoto">Upload Jewellery Photo (PNG/JPG)</label>
                <input type="file" id="jPhoto" name="photo" accept="image/png,image/jpeg,image/webp" required />
              </div>
            </div>
            <div class="form-error hidden" id="verifyGoldError"></div>
            <button type="submit" class="btn btn-primary btn-block" ${verifyLoans.length ? "" : "disabled"}>
              Save Verification, Generate QR &amp; Send Customer OTP
            </button>
          </form>
        </div>

        <div class="panel-card">
          <h3 class="panel-title">Recently Verified Jewellery &amp; Certificates</h3>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${data.jewellery
              .map(
                (j) => `
              <div style="display:flex;gap:12px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:10px;">
                <img src="${esc(j.photo_path)}" alt="${esc(j.item_name)}" style="width:72px;height:58px;object-fit:cover;border-radius:6px;" />
                <div style="flex:1;">
                  <strong style="color:var(--navy);">${esc(j.item_name)}</strong>
                  <div class="muted" style="font-size:0.84rem;">${esc(j.loan_code)} &bull; ${esc(j.weight_grams)}g ${esc(j.purity_karat)} &bull; ${esc(j.hallmark_tag)}</div>
                </div>
                <button type="button" class="btn btn-outline btn-sm" data-staff-cert="${j.id}">QR Cert</button>
              </div>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `;

    verEl.querySelectorAll("[data-staff-cert]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = data.jewellery.find((x) => String(x.id) === btn.dataset.staffCert);
        if (item) showCertificateModal(item, item.customer_name);
      });
    });

    const vForm = document.getElementById("verifyGoldForm");
    if (vForm) {
      vForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errBox = document.getElementById("verifyGoldError");
        errBox.classList.add("hidden");
        const loanId = document.getElementById("verifyLoanSelect").value;
        if (!loanId) return;

        const fd = new FormData(vForm);
        try {
          const res = await api(`/api/staff/loans/${loanId}/verify-gold`, {
            method: "POST",
            body: fd,
          });
          showToast(`Verified! Certificate ${res.certificate_number} issued. Simulated Customer OTP: ${res.simulated_otp}`, "success");
          await loadStaffDashboard();
          const newItem = state.staffData.jewellery.find((x) => x.certificate_number === res.certificate_number);
          if (newItem) showCertificateModal(newItem, newItem.customer_name);
        } catch (err) {
          errBox.textContent = err.message;
          errBox.classList.remove("hidden");
        }
      });
    }

    // 3. Registered Customers
    document.getElementById("staffTabCustomers").innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Customer Name</th>
              <th>Username</th>
              <th>Phone</th>
              <th>Email</th>
              <th>ID Last 4</th>
              <th>Home Branch</th>
            </tr>
          </thead>
          <tbody>
            ${data.customers
              .map(
                (c) => `
              <tr>
                <td><strong>${esc(c.full_name)}</strong></td>
                <td><code>${esc(c.username)}</code></td>
                <td>${esc(c.phone)}</td>
                <td>${esc(c.email)}</td>
                <td>${esc(c.id_last4)}</td>
                <td>${esc(c.branch)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  function openRegisterCustomerModal() {
    document.getElementById("genericModalTitle").textContent = "Register New Demo Customer";
    document.getElementById("genericModalBody").innerHTML = `
      <form id="regCustForm">
        <div class="form-grid-2">
          <div class="form-group">
            <label for="rcName">Full Name</label>
            <input type="text" id="rcName" required placeholder="e.g. Anitha Raj" />
          </div>
          <div class="form-group">
            <label for="rcPhone">Mobile Number</label>
            <input type="text" id="rcPhone" required placeholder="+91-98400-55667" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="rcEmail">Email Address</label>
            <input type="email" id="rcEmail" required placeholder="anitha.demo@example.com" />
          </div>
          <div class="form-group">
            <label for="rcId4">ID Last 4 Digits (for OTP check)</label>
            <input type="text" id="rcId4" maxlength="4" pattern="\\d{4}" required placeholder="e.g. 5521" />
          </div>
        </div>
        <div class="form-group">
          <label for="rcBranch">Branch</label>
          <input type="text" id="rcBranch" required value="${esc(state.user.branch)}" />
        </div>
        <div class="form-error hidden" id="rcError"></div>
        <button type="submit" class="btn btn-primary btn-block">Create Customer Profile</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("regCustForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("rcError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/staff/customers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: document.getElementById("rcName").value.trim(),
            phone: document.getElementById("rcPhone").value.trim(),
            email: document.getElementById("rcEmail").value.trim(),
            id_last4: document.getElementById("rcId4").value.trim(),
            branch: document.getElementById("rcBranch").value.trim(),
          }),
        });
        closeModal("genericModal");
        showToast(`Customer registered! Demo login: ${res.customer.username} / ${res.customer.demo_password}`, "success");
        loadStaffDashboard();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });
  }

  function openNewLoanModal() {
    const customers = (state.staffData && state.staffData.customers) || [];
    document.getElementById("genericModalTitle").textContent = "Submit Gold Loan Application";
    document.getElementById("genericModalBody").innerHTML = `
      <form id="newLoanForm">
        <div class="form-group">
          <label for="nlCustomer">Select Customer</label>
          <select id="nlCustomer" required>
            ${customers.map((c) => `<option value="${c.id}">${esc(c.full_name)} (${esc(c.phone)})</option>`).join("")}
          </select>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="nlAmount">Requested Loan Amount (₹)</label>
            <input type="number" id="nlAmount" min="5000" max="5000000" step="500" required placeholder="e.g. 110000" />
          </div>
          <div class="form-group">
            <label for="nlTenure">Tenure (Months)</label>
            <select id="nlTenure">
              <option value="6">6 Months</option>
              <option value="12" selected>12 Months</option>
              <option value="24">24 Months</option>
              <option value="36">36 Months</option>
            </select>
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="nlBranch">Branch</label>
            <input type="text" id="nlBranch" required value="${esc(state.user.branch)}" />
          </div>
          <div class="form-group">
            <label for="nlRate">Interest Rate (% p.a.)</label>
            <input type="number" id="nlRate" step="0.25" value="9.5" required />
          </div>
        </div>
        <div class="form-group">
          <label for="nlPurpose">Loan Purpose</label>
          <input type="text" id="nlPurpose" required value="Personal / Household Need" />
        </div>
        <div class="form-error hidden" id="nlError"></div>
        <button type="submit" class="btn btn-primary btn-block">Submit Loan Application</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("newLoanForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("nlError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/staff/loans", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customer_id: Number(document.getElementById("nlCustomer").value),
            requested_amount: Number(document.getElementById("nlAmount").value),
            tenure_months: Number(document.getElementById("nlTenure").value),
            branch: document.getElementById("nlBranch").value.trim(),
            interest_rate: Number(document.getElementById("nlRate").value),
            purpose: document.getElementById("nlPurpose").value.trim(),
          }),
        });
        closeModal("genericModal");
        showToast(`Loan ${res.loan_code} submitted! Next step: verify jewellery.`, "success");
        loadStaffDashboard();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });
  }

  // ---------------- Admin Dashboard ----------------
  async function loadAdminDashboard() {
    try {
      const data = await api("/api/admin/dashboard");
      state.adminData = data;
      document.getElementById("adminWelcomeTitle").textContent = `Admin Fraud Desk — ${data.user.full_name}`;
      renderNotificationsDrawer(data.notifications);

      const k = data.kpis;
      document.getElementById("adminKpiGrid").innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Total Loan Applications</div>
          <div class="kpi-value">${k.total_loans}</div>
          <div class="kpi-sub">${k.verified_loans} verified &bull; ${k.pending_loans} pending</div>
        </div>
        <div class="kpi-card gold-accent">
          <div class="kpi-label">Verified / Protected Gold</div>
          <div class="kpi-value">${k.total_gold_grams} g</div>
          <div class="kpi-sub">${data.jewellery.length} pledged records</div>
        </div>
        <div class="kpi-card alert-accent">
          <div class="kpi-label">Suspicious Activities</div>
          <div class="kpi-value">${k.suspicious_activities}</div>
          <div class="kpi-sub">Open Demo AI security alerts</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Customer Complaints</div>
          <div class="kpi-value">${k.open_complaints}</div>
          <div class="kpi-sub">Active tickets needing review</div>
        </div>
      `;

      renderAdminTabs();
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderAdminTabs() {
    const data = state.adminData;
    if (!data) return;

    const tabs = {
      overview: "adminTabOverview",
      alerts: "adminTabAlerts",
      complaints: "adminTabComplaints",
      users: "adminTabUsers",
      audit: "adminTabAudit",
    };
    Object.entries(tabs).forEach(([k, id]) => {
      document.getElementById(id).classList.toggle("hidden", state.activeAdminTab !== k);
    });
    document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.adminTab === state.activeAdminTab);
    });

    // 1. Overview & Branch-wise Reports + Charts
    const ovEl = document.getElementById("adminTabOverview");
    ovEl.innerHTML = `
      <div class="grid-2">
        <div class="chart-box">
          <h3>Branch-wise Loans &amp; Suspicious Alerts</h3>
          <div id="branchChartContainer"></div>
        </div>
        <div class="chart-box">
          <h3>Loan Pipeline Stages</h3>
          <div id="stageChartContainer"></div>
        </div>
      </div>

      <h3 style="color:var(--navy);margin:10px 0 12px;">Branch-wise Summary Report</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Branch</th>
              <th>Total Loans</th>
              <th>Approved</th>
              <th>Pending</th>
              <th>Total Loan Value</th>
              <th>Open Alerts</th>
            </tr>
          </thead>
          <tbody>
            ${data.branch_reports
              .map(
                (b) => `
              <tr>
                <td><strong>${esc(b.branch)}</strong></td>
                <td>${b.total_loans}</td>
                <td>${b.approved_loans}</td>
                <td>${b.pending_loans}</td>
                <td><strong>${fmtMoney(b.total_amount)}</strong></td>
                <td><span class="status-pill ${b.alerts > 0 ? "status-danger" : "status-approved"}">${b.alerts} Alerts</span></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    window.renderBranchBarChart(document.getElementById("branchChartContainer"), data.branch_reports);
    window.renderStageDonutChart(document.getElementById("stageChartContainer"), data.stage_distribution);

    // 2. Demo AI Fraud Alerts
    const alEl = document.getElementById("adminTabAlerts");
    alEl.innerHTML = `
      <div class="panel-card" style="margin-bottom:18px;border-left:5px solid var(--gold);">
        <strong>Demo AI Fraud Monitoring Notice:</strong>
        <span class="muted"> Predictions below are generated by our prototype explainable rule &amp; anomaly scoring engine on sample data. Review and investigate before taking action.</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Alert ID</th>
              <th>Pattern &amp; Risk Score</th>
              <th>Branch / Loan</th>
              <th>Plain-English Explanation</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${data.alerts
              .map((a) => {
                const exp = window.currentLang === "ta" && a.explanation_ta ? a.explanation_ta : a.explanation;
                return `
              <tr>
                <td><strong>${esc(a.alert_code)}</strong><div class="muted" style="font-size:0.8rem;">${esc(a.created_at)}</div></td>
                <td>
                  <strong>${esc(a.pattern_type)}</strong>
                  <div><span class="status-pill ${statusClass(a.severity)}">${esc(a.severity)} (${a.risk_score}/100)</span></div>
                </td>
                <td>${esc(a.branch)}<div class="muted" style="font-size:0.84rem;">${esc(a.loan_code || "Branch-wide")}</div></td>
                <td style="max-width:360px;">
                  ${esc(exp)}
                  ${a.investigation_notes ? `<div style="margin-top:6px;font-size:0.84rem;color:var(--navy);"><strong>Notes (${esc(a.investigator_name || "Admin")}):</strong> ${esc(a.investigation_notes)}</div>` : ""}
                </td>
                <td><span class="status-pill ${statusClass(a.status)}">${esc(a.status)}</span></td>
                <td><button type="button" class="btn btn-primary btn-sm" data-investigate="${a.id}">Investigate</button></td>
              </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    alEl.querySelectorAll("[data-investigate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const alert = data.alerts.find((x) => String(x.id) === btn.dataset.investigate);
        if (alert) openInvestigateModal(alert);
      });
    });

    // 3. Customer Complaints
    const cmpEl = document.getElementById("adminTabComplaints");
    cmpEl.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Ticket</th>
              <th>Customer</th>
              <th>Category &amp; Loan</th>
              <th>Description</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${data.complaints
              .map(
                (c) => `
              <tr>
                <td><strong>${esc(c.ticket_code)}</strong><div class="muted" style="font-size:0.8rem;">${esc(c.created_at)}</div></td>
                <td>${esc(c.customer_name)}<div class="muted" style="font-size:0.8rem;">${esc(c.customer_phone)}</div></td>
                <td><strong>${esc(c.category)}</strong><div class="muted" style="font-size:0.82rem;">${esc(c.loan_code || "General")}</div></td>
                <td style="max-width:340px;">
                  ${esc(c.description)}
                  ${c.admin_response ? `<div style="margin-top:6px;font-size:0.84rem;color:var(--success);"><strong>Response:</strong> ${esc(c.admin_response)}</div>` : ""}
                </td>
                <td><span class="status-pill ${statusClass(c.status)}">${esc(c.status)}</span></td>
                <td><button type="button" class="btn btn-outline btn-sm" data-respond-cmp="${c.id}">Respond</button></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    cmpEl.querySelectorAll("[data-respond-cmp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmp = data.complaints.find((x) => String(x.id) === btn.dataset.respondCmp);
        if (cmp) openRespondComplaintModal(cmp);
      });
    });

    // 4. Users & Staff Directory
    const usrEl = document.getElementById("adminTabUsers");
    const usersList = data.users || [];
    usrEl.innerHTML = `
      <div class="panel-card" style="margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <strong>Customer, Bank Staff &amp; Admin Accounts</strong>
          <p class="muted" style="font-size:0.9rem;">Add new Bank Staff, Customers, or Admin Fraud Desk officers.</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="inlineAddUserBtn">+ Add Staff / User</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Username</th>
              <th>Role</th>
              <th>Branch</th>
              <th>Phone / Email</th>
              <th>ID Last 4</th>
            </tr>
          </thead>
          <tbody>
            ${usersList
              .map(
                (u) => `
              <tr>
                <td><strong>${esc(u.full_name)}</strong></td>
                <td><code>${esc(u.username)}</code></td>
                <td><span class="role-badge ${esc(u.role)}">${esc(u.role)}</span></td>
                <td>${esc(u.branch)}</td>
                <td>${esc(u.phone)}<div class="muted" style="font-size:0.8rem;">${esc(u.email)}</div></td>
                <td>${esc(u.id_last4)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;
    document.getElementById("inlineAddUserBtn").addEventListener("click", openAdminAddUserModal);

    // 5. Immutable Audit History
    const audEl = document.getElementById("adminTabAudit");
    audEl.innerHTML = `
      <div class="panel-card" style="margin-bottom:18px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <strong>Tamper-Evident Audit Trail (Append-Only + SHA-256 Hash Chain)</strong>
          <p class="muted" style="font-size:0.9rem;">Database triggers block silent edits or deletions. Each entry chains cryptographically to the previous record.</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="inlineVerifyAuditBtn">Verify Chain Integrity Now</button>
      </div>
      <div id="auditVerifyBanner" class="hidden" style="margin-bottom:16px;"></div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Timestamp (UTC)</th>
              <th>Actor &amp; Role</th>
              <th>Action</th>
              <th>Details</th>
              <th>Entry Hash</th>
            </tr>
          </thead>
          <tbody>
            ${data.audit_logs
              .map(
                (r) => `
              <tr>
                <td>${r.id}</td>
                <td style="white-space:nowrap;">${esc(r.created_at)}</td>
                <td><strong>${esc(r.actor_name)}</strong><div class="muted" style="font-size:0.78rem;">${esc(r.actor_role)}</div></td>
                <td><code>${esc(r.action)}</code><div class="muted" style="font-size:0.78rem;">${esc(r.target_type)}: ${esc(r.target_id)}</div></td>
                <td>${esc(r.details)}</td>
                <td><code style="font-size:0.76rem;">${esc(String(r.entry_hash).slice(0, 14))}…</code></td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById("inlineVerifyAuditBtn").addEventListener("click", verifyAuditIntegrity);
  }

  function openInvestigateModal(alert) {
    document.getElementById("genericModalTitle").textContent = `Investigate Alert ${alert.alert_code}`;
    document.getElementById("genericModalBody").innerHTML = `
      <div style="background:var(--bg-alt);padding:14px;border-radius:10px;margin-bottom:16px;">
        <strong>${esc(alert.pattern_type)}</strong> &bull;
        <span class="status-pill ${statusClass(alert.severity)}">${esc(alert.severity)} (${alert.risk_score}/100)</span>
        <p style="margin:8px 0 0;">${esc(alert.explanation)}</p>
      </div>
      <form id="invForm">
        <div class="form-group">
          <label for="invStatus">Investigation Outcome</label>
          <select id="invStatus" required>
            <option value="Investigating" ${alert.status === "Investigating" ? "selected" : ""}>Investigating (Hold &amp; Inspect)</option>
            <option value="Confirmed Fraud" ${alert.status === "Confirmed Fraud" ? "selected" : ""}>Confirmed Fraud (Freeze Loan)</option>
            <option value="Resolved" ${alert.status === "Resolved" ? "selected" : ""}>Resolved / Cleared</option>
          </select>
        </div>
        <div class="form-group">
          <label for="invNotes">Investigation Notes (Logged to Immutable Audit Trail)</label>
          <textarea id="invNotes" rows="3" required minlength="4" placeholder="Enter verification steps taken...">${esc(alert.investigation_notes || "")}</textarea>
        </div>
        <div class="form-error hidden" id="invError"></div>
        <button type="submit" class="btn btn-primary btn-block">Save Investigation Decision</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("invForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("invError");
      errBox.classList.add("hidden");
      try {
        await api(`/api/admin/alerts/${alert.id}/investigate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: document.getElementById("invStatus").value,
            notes: document.getElementById("invNotes").value.trim(),
          }),
        });
        closeModal("genericModal");
        showToast(`Alert ${alert.alert_code} updated & logged to audit history.`, "success");
        loadAdminDashboard();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });
  }

  function openRespondComplaintModal(cmp) {
    document.getElementById("genericModalTitle").textContent = `Respond to ${cmp.ticket_code}`;
    document.getElementById("genericModalBody").innerHTML = `
      <p><strong>Customer:</strong> ${esc(cmp.customer_name)} &bull; <strong>Category:</strong> ${esc(cmp.category)}</p>
      <p style="background:var(--bg-alt);padding:12px;border-radius:8px;">${esc(cmp.description)}</p>
      <form id="cmpRespondForm">
        <div class="form-group">
          <label for="cmpResStatus">Ticket Status</label>
          <select id="cmpResStatus">
            <option value="Under Review" ${cmp.status === "Under Review" ? "selected" : ""}>Under Review</option>
            <option value="Resolved" ${cmp.status === "Resolved" ? "selected" : ""}>Resolved</option>
          </select>
        </div>
        <div class="form-group">
          <label for="cmpResText">Admin Response to Customer</label>
          <textarea id="cmpResText" rows="3" required minlength="4" placeholder="Write a clear update for the customer...">${esc(cmp.admin_response || "")}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Send Response &amp; Update Ticket</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("cmpRespondForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api(`/api/admin/complaints/${cmp.id}/respond`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: document.getElementById("cmpResStatus").value,
            admin_response: document.getElementById("cmpResText").value.trim(),
          }),
        });
        closeModal("genericModal");
        showToast(`Complaint ${cmp.ticket_code} updated.`, "success");
        loadAdminDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
  }

  async function verifyAuditIntegrity() {
    try {
      const res = await api("/api/admin/audit/verify");
      showToast(res.message, res.valid ? "success" : "error");
      const banner = document.getElementById("auditVerifyBanner");
      if (banner) {
        banner.classList.remove("hidden");
        banner.innerHTML = `
          <div class="panel-card" style="background:${res.valid ? "var(--success-bg)" : "var(--danger-bg)"};border-color:${res.valid ? "var(--success)" : "var(--danger)"};">
            <strong>${res.valid ? "✅ Integrity Verified" : "⛔ Tampering Detected"}:</strong> ${esc(res.message)}
          </div>
        `;
      }
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function openAdminAddUserModal() {
    document.getElementById("genericModalTitle").textContent = "Add Customer, Bank Staff, or Admin User";
    document.getElementById("genericModalBody").innerHTML = `
      <form id="adminAddUserForm">
        <div class="form-grid-2">
          <div class="form-group">
            <label for="auRole">Account Role</label>
            <select id="auRole" required>
              <option value="staff">Bank Staff</option>
              <option value="customer">Customer</option>
              <option value="admin">Admin Fraud Desk</option>
            </select>
          </div>
          <div class="form-group">
            <label for="auBranch">Branch</label>
            <input type="text" id="auBranch" required value="Chennai T. Nagar" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="auFullName">Full Name</label>
            <input type="text" id="auFullName" required placeholder="e.g. Deepak Verma" />
          </div>
          <div class="form-group">
            <label for="auUsername">Username</label>
            <input type="text" id="auUsername" required placeholder="e.g. deepak.staff" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="auPhone">Phone</label>
            <input type="text" id="auPhone" required placeholder="+91-98400-33221" />
          </div>
          <div class="form-group">
            <label for="auEmail">Email</label>
            <input type="email" id="auEmail" required placeholder="deepak.demo@goldguard.local" />
          </div>
        </div>
        <div class="form-grid-2">
          <div class="form-group">
            <label for="auId4">ID Last 4 Digits</label>
            <input type="text" id="auId4" maxlength="4" pattern="\\d{4}" required placeholder="e.g. 4321" />
          </div>
          <div class="form-group">
            <label for="auPassword">Password (min 6 chars)</label>
            <input type="password" id="auPassword" required placeholder="Create password" />
          </div>
        </div>
        <div class="form-error hidden" id="auError"></div>
        <button type="submit" class="btn btn-primary btn-block">Create Account</button>
      </form>
    `;
    openModal("genericModal");

    document.getElementById("adminAddUserForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("auError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            role: document.getElementById("auRole").value,
            branch: document.getElementById("auBranch").value.trim(),
            full_name: document.getElementById("auFullName").value.trim(),
            username: document.getElementById("auUsername").value.trim(),
            phone: document.getElementById("auPhone").value.trim(),
            email: document.getElementById("auEmail").value.trim(),
            id_last4: document.getElementById("auId4").value.trim(),
            password: document.getElementById("auPassword").value,
          }),
        });
        closeModal("genericModal");
        showToast(`Created ${res.user.role} account '${res.user.username}'!`, "success");
        loadAdminDashboard();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });
  }

  function captureVideoFrameDataUrl(videoEl) {
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) return "";
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.75);
  }

  // ---------------- Login & Event Wiring ----------------
  function setAuthMode(mode) {
    stopFaceCamera();
    const isSignup = mode === "signup" && state.selectedLoginRole === "customer";
    const isFace = mode === "face";
    document.getElementById("loginForm").classList.toggle("hidden", isSignup || isFace);
    document.getElementById("customerSignupForm").classList.toggle("hidden", !isSignup);
    document.getElementById("loginFacePanel").classList.toggle("hidden", !isFace);
    document.getElementById("authModeSignInBtn").className = isSignup ? "btn btn-sm btn-outline" : "btn btn-sm btn-primary";
    document.getElementById("authModeSignUpBtn").className = isSignup ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
  }

  async function startLoginFrontCamera() {
    setAuthMode("face");
    const videoEl = document.getElementById("loginFaceVideo");
    const placeholderEl = document.getElementById("loginFacePlaceholder");
    const statusEl = document.getElementById("loginFaceStatus");
    const captureBtn = document.getElementById("loginFaceCaptureBtn");

    videoEl.classList.add("hidden");
    placeholderEl.classList.remove("hidden");
    captureBtn.disabled = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      statusEl.textContent = "Front camera API unavailable in this browser — use Demo Face Scan.";
      return;
    }
    try {
      activeFaceStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      videoEl.srcObject = activeFaceStream;
      videoEl.classList.remove("hidden");
      placeholderEl.classList.add("hidden");
      captureBtn.disabled = false;
      statusEl.textContent = "Front camera active! Align your face and click 'Scan Face & Grant Access'.";
    } catch (err) {
      statusEl.textContent = "Camera access denied or unavailable (" + err.message + "). You can use Demo Face Scan.";
    }
  }

  async function submitLoginFaceVerification(method) {
    const statusEl = document.getElementById("loginFaceStatus");
    const videoEl = document.getElementById("loginFaceVideo");
    const username = document.getElementById("loginUsername").value.trim();
    const frameData = method === "front_camera" ? captureVideoFrameDataUrl(videoEl) : "";

    statusEl.textContent = "Verifying face & unlocking access…";
    try {
      const res = await api("/api/auth/face-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          role: state.selectedLoginRole,
          capture_method: method,
          frame_data: frameData,
        }),
      });
      stopFaceCamera();
      state.user = res.user;
      closeModal("loginModal");
      updateHeader();
      showToast(res.message, "success");
      openDashboardForRole();
    } catch (err) {
      statusEl.textContent = err.message;
      showToast(err.message, "error");
    }
  }

  function openLoginModal(role = "customer") {
    state.selectedLoginRole = role;
    document.querySelectorAll(".role-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.role === role);
    });
    document.getElementById("customerAuthToggle").classList.toggle("hidden", role !== "customer");
    setAuthMode("signin");
    document.getElementById("loginError").classList.add("hidden");
    document.getElementById("signupError").classList.add("hidden");
    openModal("loginModal");
  }

  function wireEvents() {
    // Mobile menu toggle
    const navToggle = document.getElementById("navToggleBtn");
    const navMenu = document.getElementById("navMenu");
    navToggle.addEventListener("click", () => {
      const open = navMenu.classList.toggle("open");
      navToggle.setAttribute("aria-expanded", String(open));
    });

    // Language switch
    document.querySelectorAll(".lang-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.currentLang = btn.dataset.lang;
        localStorage.setItem("goldguard_lang", window.currentLang);
        window.applyI18n();
        if (state.adminData && !document.getElementById("adminDashboardView").classList.contains("hidden")) {
          renderAdminTabs();
        }
      });
    });

    // Brand & landing nav links
    document.getElementById("brandHomeBtn").addEventListener("click", (e) => {
      e.preventDefault();
      showView("landingView");
    });
    document.querySelectorAll("[data-nav]").forEach((link) => {
      link.addEventListener("click", () => {
        showView("landingView");
        navMenu.classList.remove("open");
      });
    });

    // FAQ accordion
    document.querySelectorAll(".faq-question").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.parentElement.classList.toggle("open");
      });
    });

    // Login triggers
    document.getElementById("navCustomerLoginBtn").addEventListener("click", () => openLoginModal("customer"));
    document.getElementById("heroCustomerLoginBtn").addEventListener("click", () => openLoginModal("customer"));
    document.getElementById("navStaffLoginBtn").addEventListener("click", () => openLoginModal("staff"));
    document.getElementById("heroStaffLoginBtn").addEventListener("click", () => openLoginModal("staff"));
    document.getElementById("navAdminLoginBtn").addEventListener("click", () => openLoginModal("admin"));
    document.getElementById("heroAdminLoginBtn").addEventListener("click", () => openLoginModal("admin"));

    document.getElementById("authModeSignInBtn").addEventListener("click", () => setAuthMode("signin"));
    document.getElementById("authModeSignUpBtn").addEventListener("click", () => setAuthMode("signup"));
    document.getElementById("openLoginFaceIdBtn").addEventListener("click", startLoginFrontCamera);
    document.getElementById("loginFaceBackBtn").addEventListener("click", () => setAuthMode("signin"));
    document.getElementById("loginFaceCaptureBtn").addEventListener("click", () => submitLoginFaceVerification("front_camera"));
    document.getElementById("loginFaceDemoBtn").addEventListener("click", () => submitLoginFaceVerification("demo_scan"));

    document.getElementById("customerSignupForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("signupError");
      errBox.classList.add("hidden");
      try {
        const res = await api("/api/auth/register-customer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: document.getElementById("suFullName").value.trim(),
            username: document.getElementById("suUsername").value.trim(),
            phone: document.getElementById("suPhone").value.trim(),
            email: document.getElementById("suEmail").value.trim(),
            id_last4: document.getElementById("suIdLast4").value.trim(),
            branch: document.getElementById("suBranch").value.trim(),
            password: document.getElementById("suPassword").value,
          }),
        });
        state.user = res.user;
        closeModal("loginModal");
        updateHeader();
        showToast(`Account created! Welcome, ${res.user.full_name}.`, "success");
        openDashboardForRole();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });

    document.querySelectorAll(".role-tab").forEach((btn) => {
      btn.addEventListener("click", () => openLoginModal(btn.dataset.role));
    });

    // One-click demo account fill
    document.querySelectorAll(".demo-fill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        openLoginModal(btn.dataset.demoRole);
        document.getElementById("loginUsername").value = btn.dataset.demoUser;
        document.getElementById("loginPassword").value = btn.dataset.demoPass;
        document.getElementById("loginForm").dispatchEvent(new Event("submit"));
      });
    });

    // Login form submit
    document.getElementById("loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const errBox = document.getElementById("loginError");
      errBox.classList.add("hidden");
      const username = document.getElementById("loginUsername").value.trim();
      const password = document.getElementById("loginPassword").value;

      if (!username || !password) {
        errBox.textContent = "Please enter both username and password.";
        errBox.classList.remove("hidden");
        return;
      }

      try {
        const res = await api("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, password, role: state.selectedLoginRole }),
        });
        state.user = res.user;
        closeModal("loginModal");
        updateHeader();
        showToast(`Welcome, ${res.user.full_name}!`, "success");
        openDashboardForRole();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      }
    });

    // Logout & Dashboard nav
    document.getElementById("navDashboardBtn").addEventListener("click", openDashboardForRole);
    document.getElementById("navLogoutBtn").addEventListener("click", async () => {
      await api("/api/auth/logout", { method: "POST" });
      state.user = null;
      updateHeader();
      showView("landingView");
      showToast("Signed out safely.", "info");
    });

    // Notification drawer
    document.getElementById("navNotifBtn").addEventListener("click", () => {
      document.getElementById("notifDrawer").classList.toggle("hidden");
    });
    document.getElementById("closeNotifDrawerBtn").addEventListener("click", () => {
      document.getElementById("notifDrawer").classList.add("hidden");
    });

    // Close modals via delegation
    document.body.addEventListener("click", (e) => {
      const targetId = e.target.getAttribute && e.target.getAttribute("data-close-modal");
      if (targetId) {
        stopFaceCamera();
        closeModal(targetId);
      }
      if (e.target.classList && e.target.classList.contains("modal-backdrop")) {
        stopFaceCamera();
        e.target.classList.add("hidden");
      }
    });

    // Dashboard tab switchers
    document.querySelectorAll("[data-cust-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeCustTab = btn.dataset.custTab;
        renderCustomerTabs();
      });
    });
    document.querySelectorAll("[data-staff-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeStaffTab = btn.dataset.staffTab;
        renderStaffTabs();
      });
    });
    document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeAdminTab = btn.dataset.adminTab;
        renderAdminTabs();
      });
    });

    // Dashboard action buttons
    document.getElementById("custReportProblemBtn").addEventListener("click", openReportProblemModal);
    document.getElementById("staffOpenRegCustomerBtn").addEventListener("click", openRegisterCustomerModal);
    document.getElementById("staffOpenNewLoanBtn").addEventListener("click", openNewLoanModal);
    document.getElementById("adminAddUserBtn").addEventListener("click", openAdminAddUserModal);
    document.getElementById("adminRunAiScanBtn").addEventListener("click", async () => {
      try {
        const res = await api("/api/admin/fraud-scan", { method: "POST" });
        showToast(`Demo AI Scan complete: ${res.count} new alert(s) found.`, "success");
        loadAdminDashboard();
      } catch (err) {
        showToast(err.message, "error");
      }
    });
    document.getElementById("adminVerifyAuditBtn").addEventListener("click", () => {
      state.activeAdminTab = "audit";
      renderAdminTabs();
      verifyAuditIntegrity();
    });

    initGlobalSearch();
  }

  function initGlobalSearch() {
    const input = document.getElementById("globalSearchInput");
    const box = document.getElementById("globalSearchBox");
    const resultsEl = document.getElementById("globalSearchResults");
    if (!input || !resultsEl) return;

    function buildIndex() {
      const items = [
        { title: "Customer Login & Face ID Access", sub: "Portal: Customer Sign In / Sign Up", action: () => openLoginModal("customer") },
        { title: "Bank Staff Login", sub: "Portal: Register loans & verify gold", action: () => openLoginModal("staff") },
        { title: "Admin Fraud Desk", sub: "Portal: AI alerts, branch reports & audit trail", action: () => openLoginModal("admin") },
        { title: "How It Works (3 Steps)", sub: "Section: Customer Approval, Gold Verification, Loan Security", action: () => { showView("landingView"); document.getElementById("how-it-works").scrollIntoView({ behavior: "smooth" }); } },
        { title: "Security Features & Face ID", sub: "Section: OTP lock, QR certificate, Demo AI, Audit ledger", action: () => { showView("landingView"); document.getElementById("security-features").scrollIntoView({ behavior: "smooth" }); } },
        { title: "Help & Frequently Asked Questions", sub: "Section: Step-by-step guide, FAQs, Helpline", action: () => { showView("landingView"); document.getElementById("help-section").scrollIntoView({ behavior: "smooth" }); } },
      ];

      if (state.user && state.user.role === "customer" && state.customerData) {
        (state.customerData.loans || []).forEach((l) => {
          items.push({
            title: `Loan ${l.loan_code} (${l.stage})`,
            sub: `${fmtMoney(l.requested_amount)} • ${l.branch}`,
            action: () => { state.activeCustTab = "loans"; renderCustomerTabs(); },
          });
        });
        (state.customerData.jewellery || []).forEach((j) => {
          items.push({
            title: `${j.item_name} (${j.jewellery_code})`,
            sub: `${j.weight_grams}g ${j.purity_karat} • ${j.hallmark_tag}`,
            action: () => showCertificateModal(j, state.user.full_name),
          });
        });
      }

      if (state.user && state.user.role === "staff" && state.staffData) {
        (state.staffData.loans || []).forEach((l) => {
          items.push({
            title: `Loan ${l.loan_code} — ${l.customer_name}`,
            sub: `${l.stage} • ${fmtMoney(l.requested_amount)} • ${l.branch}`,
            action: () => { state.activeStaffTab = "pending"; renderStaffTabs(); },
          });
        });
        (state.staffData.jewellery || []).forEach((j) => {
          items.push({
            title: `${j.item_name} (${j.hallmark_tag})`,
            sub: `Loan ${j.loan_code} • ${j.weight_grams}g`,
            action: () => showCertificateModal(j, j.customer_name),
          });
        });
      }

      if (state.user && state.user.role === "admin" && state.adminData) {
        (state.adminData.alerts || []).forEach((a) => {
          items.push({
            title: `Alert ${a.alert_code}: ${a.pattern_type}`,
            sub: `${a.severity} (${a.risk_score}/100) • ${a.branch}`,
            action: () => { state.activeAdminTab = "alerts"; renderAdminTabs(); openInvestigateModal(a); },
          });
        });
        (state.adminData.loans || []).forEach((l) => {
          items.push({
            title: `Loan ${l.loan_code} — ${l.customer_name}`,
            sub: `${l.stage} • ${l.branch}`,
            action: () => { state.activeAdminTab = "overview"; renderAdminTabs(); },
          });
        });
        (state.adminData.complaints || []).forEach((c) => {
          items.push({
            title: `Ticket ${c.ticket_code}: ${c.category}`,
            sub: `${c.customer_name} • ${c.status}`,
            action: () => { state.activeAdminTab = "complaints"; renderAdminTabs(); },
          });
        });
      }

      return items;
    }

    function renderSearch(query) {
      const q = query.trim().toLowerCase();
      if (!q) {
        resultsEl.classList.add("hidden");
        return;
      }
      const matches = buildIndex().filter(
        (it) => it.title.toLowerCase().includes(q) || it.sub.toLowerCase().includes(q)
      ).slice(0, 8);

      if (!matches.length) {
        resultsEl.innerHTML = `<div style="padding:10px 12px;" class="muted">No matching records or sections found.</div>`;
      } else {
        resultsEl.innerHTML = matches
          .map(
            (m, i) => `
          <button type="button" class="search-result-item" data-search-idx="${i}">
            <span class="search-result-title">${esc(m.title)}</span>
            <span class="search-result-sub">${esc(m.sub)}</span>
          </button>`
          )
          .join("");
        resultsEl.querySelectorAll("[data-search-idx]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const item = matches[Number(btn.dataset.searchIdx)];
            resultsEl.classList.add("hidden");
            input.value = "";
            if (item && item.action) item.action();
          });
        });
      }
      resultsEl.classList.remove("hidden");
    }

    input.addEventListener("input", () => renderSearch(input.value));
    input.addEventListener("focus", () => {
      if (input.value.trim()) renderSearch(input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") resultsEl.classList.add("hidden");
    });
    document.addEventListener("click", (e) => {
      if (!box.contains(e.target)) resultsEl.classList.add("hidden");
    });
  }

  async function init() {
    window.applyI18n();
    wireEvents();
    try {
      const res = await api("/api/auth/me");
      if (res.user) {
        state.user = res.user;
        updateHeader();
        openDashboardForRole();
      }
    } catch (_) {
      // Remain on landing page
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
