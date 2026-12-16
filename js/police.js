let activePoliceCaseRecord = null;

function activePoliceTimelineId() {
  return $("policeManageCasesPage")?.classList.contains("active")
    ? "policeManageCaseTimeline"
    : "policeCaseTimeline";
}

async function refreshPoliceViews() {
  await renderPolice();
  if ($("policeManageCasesPage")?.classList.contains("active")) {
    await searchPoliceCases();
  }
}

async function renderPoliceManageCases() {
  if (!currentUser || currentUser.role !== "police") {
    showPage("login");
    setLoginRole("police");
    return;
  }
  const timeline = $("policeManageCaseTimeline");
  if (timeline) {
    timeline.innerHTML = "";
    timeline.classList.add("hidden");
  }
  await searchPoliceCases();
}

async function renderPolice() {
  if (!currentUser || currentUser.role !== "police") {
    showPage("login");
    setLoginRole("police");
    return;
  }
  try {
    const { metrics } = await apiGet("/api/police/dashboard");
    $("policeMetrics").innerHTML = `
      <div class="metric"><strong>${metrics.awaitingVerification}</strong><span>Awaiting verification</span></div>
      <div class="metric"><strong>${metrics.activeCases}</strong><span>Active cases</span></div>
      <div class="metric"><strong>${metrics.personFound}</strong><span>Person found (review)</span></div>
      <div class="metric"><strong>${metrics.closedCases}</strong><span>Closed cases</span></div>
      <div class="metric"><strong>${metrics.foundReports}</strong><span>Open found reports</span></div>
      <div class="metric"><strong>${metrics.openTips}</strong><span>Open sighting tips</span></div>
    `;
    await renderPoliceTable();
  } catch (error) {
    $("policeTable").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

function setPoliceTab(tab, button) {
  policeTab = tab;
  document.querySelectorAll(".tab-btn").forEach(item => item.classList.remove("active"));
  if (button) button.classList.add("active");
  $("policeCaseTimeline").innerHTML = "";
  $("policeCaseTimeline").classList.add("hidden");
  renderPoliceTable();
}

function onPoliceStatusSelectChange(caseId) {
  const select = $(`status-${caseId}`);
  const hint = $(`remarks-hint-${caseId}`);
  if (!select || !hint) return;
  const closing = select.value === "Case Closed";
  hint.classList.toggle("hidden", !closing);
}

function policeStatusControl(caseRecord) {
  if (caseRecord.currentStatus === "Case Closed") {
    return '<span class="muted">Closed (archived)</span>';
  }
  if (!caseRecord.verified) {
    return `<button class="btn btn-primary" onclick="approveMissing('${escapeHTML(caseRecord.caseId)}')">Verify &amp; publish</button>`;
  }
  const options = (caseRecord.allowedTransitions && caseRecord.allowedTransitions.length
    ? caseRecord.allowedTransitions
    : CASE_STATUSES.filter(s => s !== "Report Submitted"));
  return `
    <div class="case-update-controls">
      <select id="status-${escapeHTML(caseRecord.caseId)}" onchange="onPoliceStatusSelectChange('${escapeHTML(caseRecord.caseId)}')">
        ${options.map(status => `<option value="${escapeHTML(status)}" ${caseRecord.currentStatus === status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}
      </select>
      <textarea id="remarks-${escapeHTML(caseRecord.caseId)}" rows="2" maxlength="2000" placeholder="Investigation remarks"></textarea>
      <p id="remarks-hint-${escapeHTML(caseRecord.caseId)}" class="remarks-hint ${caseRecord.currentStatus === "Case Closed" ? "" : "hidden"}">Closure remarks are required to close a case.</p>
      <button class="btn btn-primary" onclick="updateCaseStatus('${escapeHTML(caseRecord.caseId)}', this)">Save update</button>
    </div>
  `;
}

function policeOfficerControl(caseRecord) {
  const officerName = caseRecord.assignedOfficer?.name || "";
  const officerId = caseRecord.assignedOfficer?.policeId || "";
  const station = caseRecord.assignedStation || "";
  return `
    <div class="officer-edit-controls">
      <input id="officer-name-${escapeHTML(caseRecord.caseId)}" value="${escapeHTML(officerName)}" maxlength="100" placeholder="Handling officer name" aria-label="Handling officer name for ${escapeHTML(caseRecord.caseId)}">
      <input id="officer-station-${escapeHTML(caseRecord.caseId)}" value="${escapeHTML(station)}" maxlength="120" placeholder="Assigned station" aria-label="Assigned station for ${escapeHTML(caseRecord.caseId)}">
      <div class="officer-edit-foot">
        <small>${officerId ? escapeHTML(officerId) : "Assign on save"}</small>
        <button class="btn btn-outline btn-small" type="button" onclick="saveCaseOfficer('${escapeHTML(caseRecord.caseId)}', this)">Save officer</button>
      </div>
    </div>
  `;
}

function policeCaseTable(cases, showControls, allowOfficerEdit = showControls) {
  if (!cases.length) return '<div class="empty-state">No cases match your search.</div>';
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Case ID</th>
            <th>Missing person</th>
            <th>Location</th>
            <th>Citizen / contact</th>
            <th>Current status</th>
            <th>Handling officer / station</th>
            ${showControls ? "<th>Update</th>" : ""}
          </tr>
        </thead>
        <tbody>
          ${cases.map(item => `
            <tr>
              <td><strong>${escapeHTML(item.caseId)}</strong></td>
              <td>
                ${escapeHTML(item.personName)}<br>
                <small>Age ${escapeHTML(item.age)}</small><br>
                <button class="text-btn" onclick="showPoliceCase('${escapeHTML(item.caseId)}')">Information about lost person</button>
              </td>
              <td>${escapeHTML(item.location)}</td>
              <td>
                ${escapeHTML(item.citizenName || item.reporterName)}<br>
                <small>${escapeHTML(item.reporterPhone || "")}</small>
              </td>
              <td>
                ${statusBadge(item.currentStatus)}
                ${item.verified ? "" : "<br><small>Awaiting police verification</small>"}
              </td>
              <td>${allowOfficerEdit ? policeOfficerControl(item) : `${escapeHTML(item.assignedOfficer ? `${item.assignedOfficer.name}${item.assignedOfficer.policeId ? ` (${item.assignedOfficer.policeId})` : ""}` : "Not assigned")}<br><small>${escapeHTML(item.assignedStation || "—")}</small>`}</td>
              ${showControls ? `<td>${policeStatusControl(item)}</td>` : ""}
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderFoundReportsTable(reports) {
  if (!reports.length) return '<div class="empty-state">No found-person reports have been submitted yet.</div>';
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Report ID</th>
            <th>Person details</th>
            <th>Location &amp; time</th>
            <th>Submitted by</th>
            <th>Status &amp; match</th>
            <th>Police actions</th>
          </tr>
        </thead>
        <tbody>
          ${reports.map(item => {
            const safePhoto = safePhotoSrc(item.photo);
            return `
              <tr>
                <td>
                  <strong>${escapeHTML(item.reportId)}</strong><br>
                  <small>${escapeHTML(formatDateTime(item.createdAt))}</small>
                  ${safePhoto ? `<br><img class="upload-preview" style="max-width:78px;max-height:78px;margin-top:6px" src="${safePhoto}" alt="Submitted found report">` : ""}
                </td>
                <td>
                  Age: ${escapeHTML(item.age ?? "Not specified")}<br>
                  Gender: ${escapeHTML(item.gender || "Not known")}<br>
                  <small>${escapeHTML(item.clothing || item.notes || "No description")}</small>
                </td>
                <td>
                  ${escapeHTML(item.location)}<br>
                  <small>${escapeHTML(formatDateTime(item.foundDateTime))}</small>
                </td>
                <td>
                  ${escapeHTML(item.citizenName || "Citizen")}<br>
                  <small>${escapeHTML(item.reporterPhone || "—")}</small>
                </td>
                <td>
                  ${statusBadge(item.status)}
                  ${item.matchedCaseId ? `<br><small>Linked: <button class="text-btn" onclick="showPoliceCase('${escapeHTML(item.matchedCaseId)}')">${escapeHTML(item.matchedCaseId)}</button></small>` : ""}
                  ${item.verifiedPublic ? "<br><small>Public summary enabled</small>" : ""}
                </td>
                <td>
                  <div class="case-update-controls">
                    <input id="found-officer-${escapeHTML(item.reportId)}" value="${escapeHTML(item.assignedOfficer?.name || "")}" maxlength="100" placeholder="Handling officer name" aria-label="Handling officer name for ${escapeHTML(item.reportId)}">
                    <select id="found-status-${escapeHTML(item.reportId)}">
                      ${FOUND_STATUSES.map(status => `<option value="${escapeHTML(status)}" ${item.status === status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}
                    </select>
                    <label class="inline-check">
                      <input type="checkbox" id="found-public-${escapeHTML(item.reportId)}" ${item.verifiedPublic ? "checked" : ""}>
                      Publish safe summary to search
                    </label>
                    <textarea id="found-remarks-${escapeHTML(item.reportId)}" rows="2" maxlength="2000" placeholder="Police remarks">${escapeHTML(item.policeRemarks || "")}</textarea>
                    <div style="display:flex;gap:6px">
                      <button class="btn btn-primary" style="flex:1" onclick="saveFoundStatus('${escapeHTML(item.reportId)}', this)">Save</button>
                      ${item.status !== "Matched to case" && item.status !== "Resolved"
                        ? `<button class="btn btn-outline" style="flex:1" onclick="openLinkFoundModal('${escapeHTML(item.reportId)}')">Link case</button>`
                        : ""}
                    </div>
                  </div>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderMatchCards(matches) {
  if (!matches.length) {
    return '<div class="empty-state">No automated candidate matches above the confidence threshold right now.</div>';
  }
  return matches.map(match => `
    <div class="match-card">
      <div style="flex:1 1 320px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="match-score-pill ${match.score >= 60 ? "match-score-high" : "match-score-medium"}">${match.score}% match</span>
          <strong>${escapeHTML(match.caseId)} (${escapeHTML(match.personName)}) ↔ ${escapeHTML(match.reportId)}</strong>
        </div>
        <p class="muted" style="margin:6px 0 0;font-size:12px">
          Missing: Age ${escapeHTML(match.missingAge)} · ${escapeHTML(match.missingLocation)} |
          Found: Age ~${escapeHTML(match.foundAge ?? "?")} · ${escapeHTML(match.foundLocation)}
        </p>
        <div class="match-reasons">
          ${match.reasons.map(reason => `<span class="reason-chip">${escapeHTML(reason)}</span>`).join("")}
        </div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-outline btn-small" onclick="showPoliceCase('${escapeHTML(match.caseId)}')">Inspect case</button>
        <button class="btn btn-primary btn-small" onclick="openLinkFoundModal('${escapeHTML(match.reportId)}', '${escapeHTML(match.caseId)}')">Link &amp; review</button>
      </div>
    </div>
  `).join("");
}

function renderTipsTable(tips) {
  if (!tips.length) {
    return '<div class="empty-state">No public sighting tips submitted yet.</div>';
  }
  return `
    <div class="table-wrap" style="margin-top:14px">
      <table>
        <thead>
          <tr>
            <th>Tip / Case</th>
            <th>Sighting</th>
            <th>Details &amp; source</th>
            <th>Status</th>
            <th>Police review</th>
          </tr>
        </thead>
        <tbody>
          ${tips.map(tip => `
            <tr>
              <td>
                <strong>${escapeHTML(tip.tipId)}</strong><br>
                <button class="text-btn" onclick="showPoliceCase('${escapeHTML(tip.caseId)}')">${escapeHTML(tip.caseId)}</button><br>
                <small>${escapeHTML(tip.personName)}</small>
              </td>
              <td>
                ${escapeHTML(tip.sightingLocation)}<br>
                <small>${escapeHTML(formatDateTime(tip.sightingDateTime))}</small>
              </td>
              <td>
                ${escapeHTML(tip.description)}<br>
                <small>Source: ${escapeHTML(tip.reporterName || "Anonymous")}${tip.reporterContact ? ` · ${escapeHTML(tip.reporterContact)}` : ""}</small>
              </td>
              <td>${statusBadge(tip.status)}</td>
              <td>
                <div class="case-update-controls">
                  <select id="tip-status-${escapeHTML(tip.tipId)}">
                    ${TIP_STATUSES.map(status => `<option value="${escapeHTML(status)}" ${tip.status === status ? "selected" : ""}>${escapeHTML(status)}</option>`).join("")}
                  </select>
                  <textarea id="tip-notes-${escapeHTML(tip.tipId)}" rows="2" maxlength="2000" placeholder="Officer review notes">${escapeHTML(tip.policeNotes || "")}</textarea>
                  <button class="btn btn-primary" onclick="saveTipStatus('${escapeHTML(tip.tipId)}', this)">Save tip review</button>
                </div>
              </td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

async function renderPoliceTable() {
  if (!currentUser || currentUser.role !== "police") return;
  const container = $("policeTable");

  if (policeTab === "closed") {
    try {
      const { cases } = await apiGet("/api/cases?status=Case%20Closed");
      container.innerHTML = policeCaseTable(cases, false, true);
    } catch (error) {
      container.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
    return;
  }

  if (policeTab === "found") {
    try {
      const { reports } = await apiGet("/api/found-reports");
      container.innerHTML = renderFoundReportsTable(reports);
    } catch (error) {
      container.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
    return;
  }

  if (policeTab === "matches") {
    try {
      const [{ matches }, { tips }] = await Promise.all([
        apiGet("/api/police/matches"),
        apiGet("/api/tips")
      ]);
      container.innerHTML = `
        <div class="dashboard-panel police-subpanel">
          <div class="section-heading" style="margin-bottom:10px">
            <div><span class="eyebrow">CANDIDATE MATCHING</span><h2>Suggested Found-to-Missing Matches</h2></div>
          </div>
          ${renderMatchCards(matches)}
        </div>
        <div class="dashboard-panel police-subpanel">
          <div class="section-heading" style="margin-bottom:10px">
            <div><span class="eyebrow">COMMUNITY LEADS</span><h2>Public Sighting Tips</h2></div>
          </div>
          ${renderTipsTable(tips)}
        </div>
      `;
    } catch (error) {
      container.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
    return;
  }

  if (policeTab === "audit") {
    await renderAuditLogTab();
    return;
  }

  try {
    const { cases } = await apiGet("/api/cases");
    container.innerHTML = policeCaseTable(cases.filter(item => item.currentStatus !== "Case Closed"), true);
  } catch (error) {
    container.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function searchPoliceCases() {
  const query = $("policeCaseQuery")?.value.trim() || "";
  const status = $("policeCaseStatus")?.value || "";
  const parameters = new URLSearchParams();
  if (query) parameters.set("q", query);
  if (status) parameters.set("status", status);
  else parameters.set("includeClosed", "1");
  try {
    const { cases } = await apiGet(`/api/cases?${parameters.toString()}`);
    if ($("policeCaseResults")) $("policeCaseResults").innerHTML = policeCaseTable(cases, true);
  } catch (error) {
    if ($("policeCaseResults")) $("policeCaseResults").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function renderAuditLogTab() {
  $("policeTable").innerHTML = `
    <div class="dashboard-panel" style="padding:18px">
      <div class="case-manager-search" style="margin:0 0 16px">
        <input id="auditSearchQuery" placeholder="Search Case ID, Report ID, officer, or details">
        <select id="auditActionFilter">
          <option value="">All audit actions</option>
          <option value="case.created">case.created</option>
          <option value="case.verified">case.verified</option>
          <option value="case.status_updated">case.status_updated</option>
          <option value="case.officer_updated">case.officer_updated</option>
          <option value="case.tip_submitted">case.tip_submitted</option>
          <option value="case.tip_updated">case.tip_updated</option>
          <option value="found_report.created">found_report.created</option>
          <option value="found_report.status_updated">found_report.status_updated</option>
          <option value="found_report.matched">found_report.matched</option>
          <option value="auth.password_changed">auth.password_changed</option>
          <option value="auth.password_reset_requested">auth.password_reset_requested</option>
          <option value="auth.password_reset">auth.password_reset</option>
        </select>
        <button class="btn btn-primary" onclick="searchAuditLogs()">Filter logs</button>
      </div>
      <div id="auditLogResults"><div class="empty-state">Loading audit history…</div></div>
    </div>
  `;
  await searchAuditLogs();
}

async function searchAuditLogs() {
  const query = $("auditSearchQuery")?.value.trim() || "";
  const action = $("auditActionFilter")?.value || "";
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (action) params.set("action", action);
  try {
    const { entries } = await apiGet(`/api/audit-log?${params.toString()}`);
    const target = $("auditLogResults");
    if (!target) return;
    if (!entries.length) {
      target.innerHTML = '<div class="empty-state">No audit records match your filter.</div>';
      return;
    }
    target.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            ${entries.map(entry => {
              const detailChips = Object.entries(entry.details || {})
                .filter(([, value]) => value !== "" && value !== null && value !== undefined)
                .map(([key, value]) => `<span class="reason-chip"><strong>${escapeHTML(key)}:</strong> ${escapeHTML(typeof value === "object" ? JSON.stringify(value) : String(value))}</span>`)
                .join("");
              return `
                <tr>
                  <td><small>${escapeHTML(formatDateTime(entry.createdAt))}</small></td>
                  <td>${escapeHTML(entry.actorLabel)}</td>
                  <td>${statusBadge(entry.action)}</td>
                  <td><div class="audit-details">${detailChips || '<span class="muted">—</span>'}</div></td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  } catch (error) {
    if ($("auditLogResults")) {
      $("auditLogResults").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
    }
  }
}

async function approveMissing(caseId) {
  try {
    const officerName = $(`officer-name-${caseId}`)?.value.trim() || "";
    const station = $(`officer-station-${caseId}`)?.value.trim() || "";
    await apiPost(`/api/cases/${encodeURIComponent(caseId)}/verify`, { officerName, station });
    showToast("Case verified, assigned, and published.");
    await refreshPoliceViews();
    renderSearch();
    renderHome();
  } catch (error) {
    showToast(error.message);
  }
}

async function saveCaseOfficer(caseId, button, source = "table") {
  const nameInput = $(source === "detail" ? `detail-officer-name-${caseId}` : `officer-name-${caseId}`);
  const stationInput = $(source === "detail" ? `detail-officer-station-${caseId}` : `officer-station-${caseId}`);
  const officerName = nameInput?.value.trim() || "";
  const station = stationInput?.value.trim() || "";
  if (!officerName) {
    showToast("Enter the handling police officer's name.");
    nameInput?.focus();
    return;
  }
  setButtonBusy(button, true, "Saving...");
  try {
    await apiPost(`/api/cases/${encodeURIComponent(caseId)}/officer`, { officerName, station });
    showToast(`Handling officer for ${caseId} updated to ${officerName}.`);
    await refreshPoliceViews();
    if (activePoliceCaseRecord && activePoliceCaseRecord.caseId === caseId) {
      await showPoliceCase(caseId);
    }
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function updateCaseStatus(caseId, button) {
  const status = $(`status-${caseId}`).value;
  const remarks = $(`remarks-${caseId}`).value.trim();
  const officerName = $(`officer-name-${caseId}`)?.value.trim() || "";
  const station = $(`officer-station-${caseId}`)?.value.trim() || "";
  if (status === "Case Closed" && !remarks) {
    showToast("Enter police closure remarks before closing this case.");
    $(`remarks-${caseId}`).focus();
    return;
  }
  setButtonBusy(button, true, "Saving...");
  try {
    await apiPost(`/api/cases/${encodeURIComponent(caseId)}/status`, { status, remarks, officerName, station });
    showToast(status === "Case Closed"
      ? "Case closed and moved to the police archive. The owning citizen can view the closure status in Track My Case."
      : status === "Person Found"
        ? "Person Found recorded. The owning citizen can view this update in Track My Case while public search remains private."
        : "Case status and police update saved.");
    await refreshPoliceViews();
    renderHome();
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function saveFoundStatus(reportId, button) {
  const status = $(`found-status-${reportId}`).value;
  const officerName = $(`found-officer-${reportId}`)?.value.trim() || "";
  const verifiedPublic = $(`found-public-${reportId}`).checked;
  const policeRemarks = $(`found-remarks-${reportId}`).value.trim();
  setButtonBusy(button, true, "Saving...");
  try {
    await apiPost(`/api/found-reports/${encodeURIComponent(reportId)}/status`, {
      status,
      officerName,
      verifiedPublic,
      policeRemarks
    });
    showToast(`Found report ${reportId} updated.`);
    await renderPolice();
    renderHome();
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function saveTipStatus(tipId, button) {
  const status = $(`tip-status-${tipId}`).value;
  const policeNotes = $(`tip-notes-${tipId}`).value.trim();
  setButtonBusy(button, true, "Saving...");
  try {
    await apiPost(`/api/tips/${encodeURIComponent(tipId)}/status`, { status, policeNotes });
    showToast(`Sighting tip ${tipId} updated.`);
    await refreshPoliceViews();
    if (activePoliceCaseRecord) await showPoliceCase(activePoliceCaseRecord.caseId);
  } catch (error) {
    showToast(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

function openLinkFoundModal(reportId, preselectedCaseId = "") {
  $("linkFoundReportId").value = reportId;
  $("linkFoundReportLabel").textContent = `Linking found-person report ${reportId} to an active missing-person case.`;
  $("linkCaseId").value = preselectedCaseId;
  $("linkRemarks").value = "";
  $("linkMarkPersonFound").checked = false;
  openModal("linkFoundModal");
}

function renderPoliceCaseDetails(caseRecord, targetId = activePoliceTimelineId()) {
  activePoliceCaseRecord = caseRecord;
  renderCaseTimeline(caseRecord, targetId);
  const target = $(targetId);
  const field = (label, value) => `<div class="detail-field"><small>${escapeHTML(label)}</small><strong>${value === "" || value === null || value === undefined ? "Not provided" : escapeHTML(value)}</strong></div>`;
  const section = (title, fields) => `<section class="case-report-section"><h4>${title}</h4><div class="detail-grid">${fields.map(([label, value]) => field(label, value)).join("")}</div></section>`;
  const safePhoto = safePhotoSrc(caseRecord.photo);

  const tipsSection = `
    <section class="case-report-section">
      <h4>Submitted Sighting Tips (${(caseRecord.tips || []).length})</h4>
      ${(caseRecord.tips && caseRecord.tips.length)
        ? renderTipsTable(caseRecord.tips)
        : '<p class="muted" style="margin-top:10px;font-size:13px">No public sighting tips submitted for this case yet.</p>'}
    </section>
  `;

  const matchesSection = caseRecord.currentStatus === "Case Closed"
    ? ""
    : `
      <section class="case-report-section">
        <h4>Candidate Found-Person Matches (${(caseRecord.candidateMatches || []).length})</h4>
        ${(caseRecord.candidateMatches && caseRecord.candidateMatches.length)
          ? renderMatchCards(caseRecord.candidateMatches)
          : '<p class="muted" style="margin-top:10px;font-size:13px">No open found-person reports currently match this case.</p>'}
      </section>
    `;

  const details = `
    <section class="case-report-details">
      <div class="detail-header">
        <div>
          <span class="eyebrow">AUTHORIZED POLICE CASE RECORD</span>
          <h3 style="margin:6px 0 0">${escapeHTML(caseRecord.caseId)} · Full submitted report</h3>
        </div>
        <button class="btn btn-outline btn-small" type="button" onclick="openMissingPoster(activePoliceCaseRecord)">Print Missing Poster</button>
      </div>
      ${safePhoto ? `<img class="detail-photo" src="${safePhoto}" alt="Photograph submitted with the missing-person report">` : ""}
      ${section("Person's information", [
        ["Full name", caseRecord.personName],
        ["Age", caseRecord.age],
        ["Gender", caseRecord.gender],
        ["Approximate height (cm)", caseRecord.height],
        ["Approximate weight (kg)", caseRecord.weight],
        ["Build / physical appearance", caseRecord.build],
        ["Identification marks", caseRecord.identificationMarks],
        ["Languages spoken", caseRecord.languages]
      ])}
      ${section("Last-seen information", [
        ["Date last seen", caseRecord.lastSeenDate],
        ["Approximate time", caseRecord.lastSeenTime],
        ["Last-seen location / address", caseRecord.location],
        ["Clothing worn", caseRecord.clothing],
        ["Other belongings", caseRecord.belongings],
        ["Additional circumstances", caseRecord.circumstances]
      ])}
      ${section("Complainant / police information", [
        ["Complainant name", caseRecord.reporterName],
        ["Relationship to person", caseRecord.reporterRelation],
        ["Contact phone", caseRecord.reporterPhone],
        ["Contact email", caseRecord.reporterEmail],
        ["Police station contacted", caseRecord.policeStationContacted],
        ["Complaint / FIR / CSR number", caseRecord.complaintReference],
        ["Other information for police", caseRecord.policeNotes]
      ])}
        <section class="case-report-section">
          <h4>Handling Police Officer</h4>
          <div class="detail-grid" style="align-items:end">
            <label style="margin:0">Handling officer name *<input id="detail-officer-name-${escapeHTML(caseRecord.caseId)}" value="${escapeHTML(caseRecord.assignedOfficer?.name || "")}" maxlength="100" placeholder="Enter officer name"></label>
            <label style="margin:0">Assigned police station<input id="detail-officer-station-${escapeHTML(caseRecord.caseId)}" value="${escapeHTML(caseRecord.assignedStation || "")}" maxlength="120" placeholder="Enter police station"></label>
          </div>
          <button class="btn btn-primary btn-small" type="button" onclick="saveCaseOfficer('${escapeHTML(caseRecord.caseId)}', this, 'detail')">Save handling officer</button>
        </section>
      ${matchesSection}
      ${tipsSection}
    </section>
  `;

  target.innerHTML = `${details}${target.innerHTML}`;
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function showPoliceCase(caseId) {
  try {
    const result = await apiGet(`/api/cases/${encodeURIComponent(caseId)}`);
    renderPoliceCaseDetails(result.case);
  } catch (error) {
    showToast(error.message);
  }
}

function initPoliceHandlers() {
  if ($("policeCaseQuery")) {
    $("policeCaseQuery").addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        searchPoliceCases();
      }
    });
  }
  if ($("policeCaseStatus")) {
    $("policeCaseStatus").addEventListener("change", searchPoliceCases);
  }

  const linkForm = $("linkFoundForm");
  if (!linkForm) return;
  linkForm.addEventListener("submit", async event => {
    event.preventDefault();
    const reportId = $("linkFoundReportId").value;
    const caseId = $("linkCaseId").value.trim().toUpperCase();
    const remarks = $("linkRemarks").value.trim();
    const markPersonFound = $("linkMarkPersonFound").checked;
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Linking...");
    try {
      await apiPost(`/api/found-reports/${encodeURIComponent(reportId)}/link`, {
        caseId,
        remarks,
        markPersonFound
      });
      closeModal("linkFoundModal");
      showToast(`Found report ${reportId} linked to ${caseId}.`);
      await refreshPoliceViews();
      if (activePoliceCaseRecord && activePoliceCaseRecord.caseId === caseId) {
        await showPoliceCase(caseId);
      }
      renderHome();
    } catch (error) {
      showToast(error.message);
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });
}
