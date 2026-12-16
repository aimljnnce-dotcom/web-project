let activePublicCaseRecord = null;
let publicFoundCache = [];
let citizenOtpSent = false;

function showPage(name) {
  if (currentUser?.role === "police" && !["police", "policeManageCases", "changePassword"].includes(name)) {
    showToast("Police accounts can access only the police workspace.");
    name = "police";
  }
  if (currentUser?.role !== "police" && ["police", "policeManageCases"].includes(name)) {
    if (currentUser?.role === "citizen") {
      showToast("This section is available only to police accounts.");
      name = "citizenDashboard";
    } else {
      showToast("Please sign in with a police account.");
      name = "login";
      setLoginRole("police");
    }
  }
  document.querySelectorAll(".page").forEach(page => page.classList.remove("active"));
  const page = $(`${name}Page`);
  if (page) page.classList.add("active");
  document.querySelectorAll(".nav-link").forEach(button => {
    button.classList.toggle("active", button.dataset.page === name);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (name === "home") renderHome();
  if (name === "search") renderSearch();
  if (name === "police") renderPolice();
  if (name === "policeManageCases") renderPoliceManageCases();
  if (name === "citizenDashboard") renderCitizenDashboard();
  if (name === "report" || name === "found") fillReporterFields();
}

function updateNav() {
  const nav = $("mainNav");
  const area = $("navActions");
  if (currentUser?.role === "police") {
    nav.innerHTML = `<button class="nav-link" data-page="police" onclick="showPage('police')">Police Dashboard</button><button class="nav-link" data-page="policeManageCases" onclick="showPage('policeManageCases')">Manage Cases</button>`;
    area.innerHTML = `<span class="nav-user-label">Officer: ${escapeHTML(currentUser.name)}</span><button class="btn btn-primary" onclick="logout()">Logout</button>`;
    return;
  }
  const badge = unreadNotificationsCount > 0
    ? `<span class="nav-badge" aria-label="${unreadNotificationsCount} unread updates">${unreadNotificationsCount}</span>`
    : "";
  nav.innerHTML = `<button class="nav-link" data-page="home" onclick="showPage('home')">Home</button><button class="nav-link" data-page="search" onclick="showPage('search')">Search Reports</button><button class="nav-link" data-page="citizenDashboard" onclick="requireCitizen('citizenDashboard')">Track My Case ${badge}</button><button class="nav-link" data-page="report" onclick="requireCitizen('report')">Report Missing</button><button class="nav-link" data-page="found" onclick="requireCitizen('found')">Report Found</button>`;
  if (!currentUser) {
    area.innerHTML = `<button class="btn btn-outline" onclick="showPage('login')">Login</button><button class="btn btn-primary" onclick="showPage('register')">Create account</button>`;
    return;
  }
  area.innerHTML = `<span class="nav-user-label">Hi, ${escapeHTML(currentUser.name.split(" ")[0])}</span><button class="btn btn-primary" onclick="logout()">Logout</button>`;
}

function syncChangePasswordMode() {
  const isPolice = loginRole === "police";
  if ($("changePasswordHeading")) {
    $("changePasswordHeading").textContent = isPolice ? "Change police password" : "Reset citizen password";
    $("changePasswordSubtitle").textContent = isPolice
      ? "Verify your Police ID, email, and current password to set a new password."
      : "Enter your registered email and mobile number to receive a 6-digit verification code — no current password needed.";
  }
  $("changePoliceIdWrap").classList.toggle("hidden", !isPolice);
  $("changePoliceId").required = isPolice;
  $("currentPasswordWrap").classList.toggle("hidden", !isPolice);
  $("currentPassword").required = isPolice;

  $("changePhoneWrap").classList.toggle("hidden", isPolice);
  $("changePhone").required = !isPolice;
  $("citizenRequestOtpWrap").classList.toggle("hidden", isPolice);

  const showOtpInputs = !isPolice && citizenOtpSent;
  $("citizenOtpCodeWrap").classList.toggle("hidden", !showOtpInputs);
  $("changeOtpCode").required = showOtpInputs;
  $("demoOtpBanner").classList.toggle("hidden", !showOtpInputs);

  const showPasswordFields = isPolice || citizenOtpSent;
  $("newPasswordFieldsWrap").classList.toggle("hidden", !showPasswordFields);
  $("newPassword").required = showPasswordFields;
  $("confirmPassword").required = showPasswordFields;
}

function resetCitizenOtpState() {
  citizenOtpSent = false;
  if ($("changeOtpCode")) $("changeOtpCode").value = "";
  if ($("demoOtpBanner")) $("demoOtpBanner").innerHTML = "";
  if ($("requestResetCodeBtn")) $("requestResetCodeBtn").textContent = "Send 6-digit verification code";
  syncChangePasswordMode();
}

function setLoginRole(role) {
  loginRole = role;
  for (const [id, selected] of [
    ["citizenRoleBtn", role === "citizen"],
    ["changeCitizenRoleBtn", role === "citizen"],
    ["policeRoleBtn", role === "police"],
    ["changePoliceRoleBtn", role === "police"]
  ]) {
    $(id).classList.toggle("selected", selected);
  }
  $("loginPoliceIdWrap").classList.toggle("hidden", role !== "police");
  $("loginPoliceId").required = role === "police";
  resetCitizenOtpState();
}

function togglePassword(inputId, button) {
  const input = $(inputId);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  button.textContent = show ? "Hide" : "Show";
  button.setAttribute("aria-label", show ? "Hide password" : "Show password");
}

function requireCitizen(page) {
  if (!currentUser) {
    pendingPage = page;
    showToast("Please sign in as a citizen to continue.");
    showPage("login");
    setLoginRole("citizen");
    return;
  }
  if (currentUser.role !== "citizen") {
    showToast("This action is for citizen accounts.");
    return;
  }
  showPage(page);
}

function fillReporterFields() {
  if (!currentUser || currentUser.role !== "citizen") return;
  if ($("mReporter")) $("mReporter").value = currentUser.name;
  if ($("mPhone")) $("mPhone").value = currentUser.phone;
  if ($("mEmail")) $("mEmail").value = currentUser.email;
  if ($("fPhone")) $("fPhone").value = currentUser.phone;
}

async function logout() {
  try {
    await apiPost("/api/logout");
    currentUser = null;
    unreadNotificationsCount = 0;
    pendingPage = "";
    $("loginForm").reset();
    if ($("citizenCaseTimeline")) {
      delete $("citizenCaseTimeline").dataset.activeCaseId;
      $("citizenCaseTimeline").innerHTML = '<div class="empty-state">Choose one of your cases or search by Case ID to view its timeline.</div>';
    }
    if ($("citizenCaseId")) $("citizenCaseId").value = "";
    setLoginRole("citizen");
    updateNav();
    showToast("You have signed out.");
    showPage("home");
  } catch (error) {
    showToast(error.message);
  }
}

async function refreshCitizenUnreadCount() {
  if (!currentUser || currentUser.role !== "citizen") {
    unreadNotificationsCount = 0;
    return;
  }
  try {
    const { notifications } = await apiGet("/api/notifications");
    unreadNotificationsCount = notifications.filter(item => !item.readAt).length;
    updateNav();
  } catch {
    unreadNotificationsCount = 0;
  }
}

async function signIn(user) {
  $("loginPassword").value = "";
  currentUser = user;
  await refreshCitizenUnreadCount();
  updateNav();
  showToast("Signed in successfully.");
  const destination = pendingPage || (user.role === "police" ? "police" : "citizenDashboard");
  pendingPage = "";
  showPage(destination);
}

function reportFromCase(item) {
  return {
    id: item.caseId,
    caseId: item.caseId,
    name: item.personName,
    age: item.age,
    gender: item.gender,
    location: item.location,
    lastSeenDate: item.lastSeenDate,
    photo: item.photo,
    status: item.currentStatus,
    submitted: item.createdAt,
    type: "missing"
  };
}

function reportFromFound(item) {
  return {
    id: item.reportId,
    reportId: item.reportId,
    name: "Found-person information",
    age: item.age,
    gender: item.gender,
    location: item.location,
    photo: "",
    status: item.status,
    submitted: item.createdAt,
    type: "found"
  };
}

function photoMarkup(item) {
  const src = safePhotoSrc(item.photo);
  return src
    ? `<img class="person-photo" src="${src}" alt="Submitted report photograph">`
    : '<div class="person-photo">✦</div>';
}

function cardMarkup(item) {
  const title = item.type === "missing" ? (item.name || "Name not provided") : "Found-person information";
  const sub = item.type === "missing"
    ? `Age: ${escapeHTML(item.age ?? "Not known")} · ${escapeHTML(item.gender || "Not specified")}`
    : `Approx. age: ${escapeHTML(item.age ?? "Not known")}${item.gender ? ` · ${escapeHTML(item.gender)}` : ""}`;
  const statusClass = `status-${String(item.status || "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  const detailsButton = item.type === "missing"
    ? `<button class="btn btn-outline" onclick="viewPublicCase('${escapeHTML(item.caseId)}')">View details</button>`
    : `<button class="btn btn-outline" onclick="viewPublicFound('${escapeHTML(item.reportId)}')">View details</button>`;

  return `
    <article class="person-card">
      ${photoMarkup(item)}
      <div class="person-info">
        <span class="pill ${statusClass}">${escapeHTML(item.status)}</span>
        <h3>${escapeHTML(title)}</h3>
        <p>${sub}</p>
        <p>⌖ ${escapeHTML(item.location || "Location not provided")}</p>
        ${item.lastSeenDate ? `<p>Last seen: ${escapeHTML(item.lastSeenDate)}</p>` : ""}
        ${item.caseId ? `<p class="case-id-label">Case ID: ${escapeHTML(item.caseId)}</p>` : ""}
        ${item.reportId ? `<p class="case-id-label">Report ID: ${escapeHTML(item.reportId)}</p>` : ""}
        <div class="card-actions">${detailsButton}</div>
      </div>
    </article>
  `;
}

async function renderHome() {
  try {
    const [{ reports }, { reports: foundReports }, { stats }] = await Promise.all([
      apiGet("/api/public/reports"),
      apiGet("/api/public/found-reports"),
      apiGet("/api/public/stats")
    ]);
    const missingReports = reports
      .filter(report => !["Person Found", "Case Closed"].includes(report.currentStatus))
      .map(reportFromCase);
    publicFoundCache = foundReports;
    const publicFound = foundReports.map(reportFromFound);

    if ($("statTotalMissing")) $("statTotalMissing").textContent = stats.totalMissing;
    $("statMissing").textContent = stats.activeMissing;
    $("statFound").textContent = stats.totalFound;
    $("statResolved").textContent = stats.resolvedCases;

    const items = [...missingReports, ...publicFound]
      .sort((left, right) => new Date(right.submitted) - new Date(left.submitted))
      .slice(0, 3);

    $("recentCards").innerHTML = items.length
      ? items.map(cardMarkup).join("")
      : stats.awaitingVerification > 0
        ? `<div class="empty-state">${stats.awaitingVerification} submitted report${stats.awaitingVerification === 1 ? " is" : "s are"} currently awaiting police verification before public listing.</div>`
        : stats.resolvedCases > 0
          ? `<div class="empty-state">No active missing alerts are open right now. ${stats.resolvedCases} reported case${stats.resolvedCases === 1 ? " has" : "s have"} been resolved or closed.</div>`
          : '<div class="empty-state">No verified reports have been published yet.</div>';
    $("recentClosedCards").innerHTML = stats.resolvedCases > 0
      ? `<div class="empty-state">${stats.resolvedCases} resolved or closed case${stats.resolvedCases === 1 ? "" : "s"} out of ${stats.totalMissing} total missing report${stats.totalMissing === 1 ? "" : "s"} (${stats.totalFound} found-person report${stats.totalFound === 1 ? "" : "s"} logged). Full closure details remain private in the authorized police dashboard.</div>`
      : '<div class="empty-state">Closed case details are available only in the authorized police dashboard.</div>';
  } catch (error) {
    $("recentCards").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function renderSearch() {
  const requestNumber = ++searchRequest;
  const query = ($("searchInput").value || "").trim().toLowerCase();
  const filter = $("statusFilter").value || "all";
  try {
    const [{ reports }, { reports: foundReports }] = await Promise.all([
      apiGet("/api/public/reports"),
      apiGet("/api/public/found-reports")
    ]);
    if (requestNumber !== searchRequest) return;
    publicFoundCache = foundReports;
    const searchable = [...reports.map(reportFromCase), ...foundReports.map(reportFromFound)];
    const matches = searchable.filter(item => {
      const haystack = [item.caseId, item.reportId, item.name, item.location, item.status].join(" ").toLowerCase();
      return haystack.includes(query) && (filter === "all" || item.status === filter);
    });
    $("searchCards").innerHTML = matches.length
      ? matches.map(cardMarkup).join("")
      : '<div class="empty-state">No matching verified reports found.</div>';
    $("recentClosedSearchCards").innerHTML = '<div class="empty-state">Closed case details are available only in the authorized police dashboard.</div>';
  } catch (error) {
    $("searchCards").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function viewPublicCase(caseId) {
  try {
    const { report: item } = await apiGet(`/api/public/reports/${encodeURIComponent(caseId)}`);
    activePublicCaseRecord = item;
    const safePhoto = safePhotoSrc(item.photo);
    const fields = [
      ["Case ID", item.caseId],
      ["Age", item.age],
      ["Gender", item.gender],
      ["Height (cm)", item.height],
      ["Build", item.build],
      ["Identification marks", item.identificationMarks],
      ["Languages spoken", item.languages],
      ["Date last seen", [item.lastSeenDate, item.lastSeenTime].filter(Boolean).join(" ")],
      ["Last-seen location", item.location],
      ["Clothing worn", item.clothing],
      ["Assigned station", item.assignedStation],
      ["Current status", item.currentStatus],
      ["Last updated", formatDateTime(item.updatedAt)]
    ];

    $("detailContent").innerHTML = `
      <div class="back-row">
        <button class="text-btn" onclick="showPage('search')">← Back to reports</button>
      </div>
      <article class="detail-card">
        <div class="detail-header">
          <div>
            <span class="eyebrow">POLICE-VERIFIED MISSING-PERSON REPORT</span>
            <h2>${escapeHTML(item.personName || "Missing person")}</h2>
          </div>
          <div class="detail-actions">
            <button class="btn btn-outline btn-small" type="button" onclick="openMissingPoster(activePublicCaseRecord)">Print Missing Poster</button>
            <button class="btn btn-primary btn-small" type="button" onclick="openTipModal(activePublicCaseRecord.caseId, activePublicCaseRecord.personName)">Submit Sighting / Tip</button>
          </div>
        </div>
        ${safePhoto ? `<img class="detail-photo" src="${safePhoto}" alt="Report photo">` : ""}
        <div class="detail-grid">
          ${fields.map(([label, value]) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${escapeHTML(value === 0 ? "0" : (value || "Not provided"))}</strong></div>`).join("")}
        </div>
      </article>
    `;
    showPage("detail");
  } catch (error) {
    showToast(error.message);
  }
}

function viewPublicFound(reportId) {
  const item = publicFoundCache.find(report => report.reportId === reportId);
  if (!item) {
    showToast("This found-person summary is no longer available.");
    return;
  }
  const fields = [
    ["Report ID", item.reportId],
    ["Approximate age", item.age ?? "Not provided"],
    ["Gender", item.gender || "Not specified"],
    ["Approximate height (cm)", item.height || "Not provided"],
    ["Clothing / appearance", item.clothing || "Not provided"],
    ["Found at", item.location],
    ["Date and time", formatDateTime(item.foundDateTime)],
    ["Additional observations", item.notes || "Not provided"],
    ["Status", item.status]
  ];
  $("detailContent").innerHTML = `
    <div class="back-row">
      <button class="text-btn" onclick="showPage('search')">← Back to reports</button>
    </div>
    <article class="detail-card">
      <span class="eyebrow">POLICE-REVIEWED FOUND-PERSON SUMMARY</span>
      <h2>Found-person report ${escapeHTML(item.reportId)}</h2>
      <div class="notice">Photographs and reporter contact numbers are omitted publicly to protect potentially vulnerable individuals.</div>
      <div class="detail-grid">
        ${fields.map(([label, value]) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${escapeHTML(value)}</strong></div>`).join("")}
      </div>
    </article>
  `;
  showPage("detail");
}

function openTipModal(caseId, personName) {
  $("tipForm").reset();
  $("tipCaseId").value = caseId;
  $("tipModalCaseLabel").textContent = `Submitting confidential lead for ${caseId} (${personName}).`;
  if (currentUser && currentUser.role === "citizen") {
    $("tipReporterName").value = currentUser.name;
    $("tipReporterContact").value = currentUser.phone || currentUser.email;
  }
  openModal("tipModal");
}

async function requestCitizenResetCode(button) {
  const emailInput = $("changeEmail");
  const phoneInput = $("changePhone");
  if (!emailInput.reportValidity() || !phoneInput.reportValidity()) return;

  const email = emailInput.value.trim().toLowerCase();
  const phone = phoneInput.value.trim().replace(/[\s()-]/g, "");
  setButtonBusy(button, true, "Sending code...");
  try {
    const result = await apiPost("/api/citizens/request-password-reset", { email, phone });
    citizenOtpSent = true;
    syncChangePasswordMode();
    $("demoOtpBanner").innerHTML = `
      <strong>Simulated 6-digit verification code: <span class="otp-code-value">${escapeHTML(result.demoCode)}</span></strong>
      <small>Enter this code below with your new password (valid for 10 minutes; also logged to the server console).</small>
    `;
    if ($("requestResetCodeBtn")) $("requestResetCodeBtn").textContent = "Resend verification code";
    showToast("6-digit verification code generated.");
    $("changeOtpCode").focus();
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonBusy(button, false);
    if (citizenOtpSent && $("requestResetCodeBtn")) {
      $("requestResetCodeBtn").textContent = "Resend verification code";
    }
  }
}

function initAuthAndPublicHandlers() {
  $("loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Signing in...");
    try {
      const email = $("loginEmail").value.trim().toLowerCase();
      const password = $("loginPassword").value;
      const result = loginRole === "police"
        ? await apiPost("/api/police/login", {
          email,
          policeId: $("loginPoliceId").value.trim().toUpperCase(),
          password
        })
        : await apiPost("/api/citizens/login", { email, password });
      await signIn(result.user);
    } catch (error) {
      showToast(error.message || "Unable to verify your login. Please try again.");
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });

  $("registerForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!$("registerForm").reportValidity()) return;
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Creating account...");
    try {
      const result = await apiPost("/api/citizens/register", {
        name: $("regName").value.trim(),
        email: $("regEmail").value.trim().toLowerCase(),
        phone: $("regPhone").value.trim().replace(/[\s()-]/g, ""),
        password: $("regPassword").value
      });
      $("registerForm").reset();
      $("loginEmail").value = result.user.email;
      showToast("Account created; please sign in.");
      showPage("login");
      setLoginRole("citizen");
    } catch (error) {
      showToast(error.message);
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });

  $("changePasswordForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (loginRole === "citizen" && !citizenOtpSent) {
      await requestCitizenResetCode($("requestResetCodeBtn"));
      return;
    }
    const newPassword = $("newPassword").value;
    if (newPassword !== $("confirmPassword").value) {
      showToast("New passwords do not match.");
      return;
    }
    const submitBtn = $("savePasswordBtn");
    setButtonBusy(submitBtn, true, "Saving password...");
    try {
      const email = $("changeEmail").value.trim().toLowerCase();
      if (loginRole === "police") {
        await apiPost("/api/police/change-password", {
          email,
          policeId: $("changePoliceId").value.trim().toUpperCase(),
          currentPassword: $("currentPassword").value,
          newPassword
        });
      } else {
        await apiPost("/api/citizens/reset-password", {
          email,
          phone: $("changePhone").value.trim().replace(/[\s()-]/g, ""),
          code: $("changeOtpCode").value.trim(),
          newPassword
        });
      }
      $("changePasswordForm").reset();
      resetCitizenOtpState();
      $("loginEmail").value = email;
      showToast("Password updated. Sign in with your new password.");
      showPage("login");
    } catch (error) {
      showToast(error.message || "Unable to change your password. Please try again.");
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });

  $("changeEmail").addEventListener("input", () => {
    if (loginRole === "citizen" && citizenOtpSent) resetCitizenOtpState();
  });
  $("changePhone").addEventListener("input", () => {
    if (loginRole === "citizen" && citizenOtpSent) resetCitizenOtpState();
  });

  $("tipForm").addEventListener("submit", async event => {
    event.preventDefault();
    const caseId = $("tipCaseId").value;
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Sending tip...");
    try {
      const result = await apiPost(`/api/public/reports/${encodeURIComponent(caseId)}/tips`, {
        sightingLocation: $("tipLocation").value.trim(),
        sightingDateTime: $("tipDateTime").value,
        description: $("tipDescription").value.trim(),
        reporterName: $("tipReporterName").value.trim(),
        reporterContact: $("tipReporterContact").value.trim()
      });
      closeModal("tipModal");
      $("tipForm").reset();
      showToast(`Thank you. Tip ${result.tipId} has been forwarded privately to police.`);
    } catch (error) {
      showToast(error.message);
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });

  $("searchInput").addEventListener("input", renderSearch);
  $("statusFilter").addEventListener("change", renderSearch);
}

window.addEventListener("load", async () => {
  initAuthAndPublicHandlers();
  initCitizenHandlers();
  initPoliceHandlers();
  setLoginRole("citizen");

  try {
    const result = await apiGet("/api/session");
    currentUser = result.user;
    await refreshCitizenUnreadCount();
  } catch (error) {
    if (error.status !== 401) showToast(error.message);
  }
  updateNav();
  if (currentUser?.role === "police") showPage("police");
  else renderHome();
});
