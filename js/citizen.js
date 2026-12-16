function renderCaseTimeline(caseRecord, targetId) {
  const target = $(targetId);
  target.classList.remove("hidden");
  const entries = Array.isArray(caseRecord.history) ? caseRecord.history : [];
  const currentIndex = CASE_STATUSES.indexOf(caseRecord.currentStatus);

  const timeline = CASE_STATUSES.map((status, index) => {
    const statusEntries = entries.filter(entry => entry.status === status);
    const isCurrent = status === caseRecord.currentStatus;
    const isPassed = currentIndex > -1 && index < currentIndex;
    const state = isCurrent
      ? "current"
      : (statusEntries.length || isPassed)
        ? "complete"
        : "pending";
    const entryMarkup = statusEntries.length
      ? statusEntries.map(entry => `<div class="timeline-update"><time>${escapeHTML(formatDateTime(entry.createdAt))}</time><p>${escapeHTML(entry.remarks || "No remarks provided.")}</p><small>Updated by ${escapeHTML(entry.actorName || entry.actorType)}${entry.policeId ? ` · ${escapeHTML(entry.policeId)}` : ""}${entry.policeStation ? ` · ${escapeHTML(entry.policeStation)}` : ""}</small></div>`).join("")
      : isPassed
        ? '<p class="timeline-pending">Completed prior to current stage</p>'
        : '<p class="timeline-pending">Pending</p>';
    const currentLabel = isCurrent ? ' <span class="timeline-current-tag">Current stage</span>' : "";
    return `<li class="timeline-item ${state}"><span class="timeline-marker" aria-hidden="true"></span><div class="timeline-content"><strong>${escapeHTML(status)}${currentLabel}</strong>${entryMarkup}</div></li>`;
  }).join("");

  const officerText = caseRecord.assignedOfficer
    ? `${caseRecord.assignedOfficer.name}${caseRecord.assignedOfficer.policeId ? ` (${caseRecord.assignedOfficer.policeId})` : ""}`
    : "Pending assignment";
  const latestUpdateText = caseRecord.currentRemarks
    || (caseRecord.currentStatus === "Case Closed"
      ? "Case closed by police."
      : caseRecord.currentStatus === "Person Found"
        ? "Person marked as found by police."
        : "No remarks added yet.");

  target.innerHTML = `
    <h3>${escapeHTML(caseRecord.caseId)} · ${escapeHTML(caseRecord.personName)}</h3>
    <div class="case-timeline-heading">
      <div>
        ${statusBadge(caseRecord.currentStatus)}
        <p>Last updated ${escapeHTML(formatDateTime(caseRecord.updatedAt))}</p>
      </div>
    </div>
    <div class="case-handling-summary">
      <div class="detail-field"><small>Handling police officer</small><strong>${escapeHTML(officerText)}</strong></div>
      <div class="detail-field"><small>Assigned police station</small><strong>${escapeHTML(caseRecord.assignedStation || "Pending assignment")}</strong></div>
      <div class="detail-field"><small>Last-seen location</small><strong>${escapeHTML(caseRecord.location || "Not provided")}</strong></div>
      <div class="detail-field"><small>Latest police update</small><strong>${escapeHTML(latestUpdateText)}</strong></div>
    </div>
    <ol class="case-timeline">${timeline}</ol>
  `;
}

function syncActiveCitizenCard(caseId) {
  document.querySelectorAll("#citizenCases .case-card").forEach(card => {
    card.classList.toggle("active-case", card.dataset.caseId === caseId);
  });
}

function citizenCaseCard(caseRecord) {
  const isSelected = $("citizenCaseTimeline")?.dataset.activeCaseId === caseRecord.caseId;
  return `
    <article class="case-card ${isSelected ? "active-case" : ""}" data-case-id="${escapeHTML(caseRecord.caseId)}">
      <div class="case-card-heading">
        <strong>${escapeHTML(caseRecord.caseId)}</strong>
        ${statusBadge(caseRecord.currentStatus)}
      </div>
      <h3>${escapeHTML(caseRecord.personName)}</h3>
      <p>${escapeHTML(caseRecord.location)}</p>
      <p>Handling officer: ${escapeHTML(caseRecord.assignedOfficer ? caseRecord.assignedOfficer.name : "Pending assignment")}</p>
      <p class="muted">Last updated ${escapeHTML(formatDateTime(caseRecord.updatedAt))}</p>
      <button class="btn btn-outline" type="button" onclick="showCitizenCase('${escapeHTML(caseRecord.caseId)}', true)">View timeline</button>
    </article>
  `;
}

function citizenFoundCard(report) {
  return `
    <article class="case-card">
      <div class="case-card-heading">
        <strong>${escapeHTML(report.reportId)}</strong>
        ${statusBadge(report.status)}
      </div>
      <h3>Found-person submission</h3>
      <p>Location: ${escapeHTML(report.location)}</p>
      <p>Approx. age: ${escapeHTML(report.age ?? "Not specified")}${report.gender ? ` · ${escapeHTML(report.gender)}` : ""}</p>
      <p>Handling officer: ${escapeHTML(report.assignedOfficer ? report.assignedOfficer.name : "Pending police review")}</p>
      <p class="muted">Submitted ${escapeHTML(formatDateTime(report.createdAt))}</p>
    </article>
  `;
}

async function renderCitizenDashboard() {
  if (!currentUser || currentUser.role !== "citizen") return;
  try {
    const [{ cases }, { notifications }, { reports: foundReports }] = await Promise.all([
      apiGet("/api/cases"),
      apiGet("/api/notifications"),
      apiGet("/api/found-reports")
    ]);

    unreadNotificationsCount = notifications.filter(item => !item.readAt).length;
    if (typeof updateNav === "function") updateNav();

    $("citizenCases").innerHTML = cases.length
      ? cases.map(citizenCaseCard).join("")
      : '<div class="empty-state">You have not submitted any missing-person cases yet.</div>';

    if (cases.length && !$("citizenCaseTimeline").dataset.activeCaseId) {
      $("citizenCaseTimeline").dataset.activeCaseId = cases[0].caseId;
      if ($("citizenCaseId")) $("citizenCaseId").value = cases[0].caseId;
      renderCaseTimeline(cases[0], "citizenCaseTimeline");
      syncActiveCitizenCard(cases[0].caseId);
    } else if ($("citizenCaseTimeline").dataset.activeCaseId) {
      const activeMatch = cases.find(item => item.caseId === $("citizenCaseTimeline").dataset.activeCaseId);
      if (activeMatch) {
        renderCaseTimeline(activeMatch, "citizenCaseTimeline");
        syncActiveCitizenCard(activeMatch.caseId);
      }
    }

    $("citizenFoundReports").innerHTML = foundReports.length
      ? foundReports.map(citizenFoundCard).join("")
      : '<div class="empty-state">You have not submitted any found-person reports yet.</div>';

    $("citizenNotifications").innerHTML = notifications.length
      ? `<div class="notification-heading"><h3>Case notifications</h3><button class="text-btn" onclick="markNotificationsRead()">Mark all as read</button></div>${notifications.map(notification => `<button class="notification-card ${notification.readAt ? "read" : "unread"}" onclick="showCitizenCase('${escapeHTML(notification.caseId)}', true)"><strong>${escapeHTML(notification.caseId)}</strong><span>${escapeHTML(notification.message)}</span><time>${escapeHTML(formatDateTime(notification.createdAt))}</time></button>`).join("")}`
      : '<div class="empty-state">No case updates yet.</div>';
  } catch (error) {
    $("citizenCases").innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function showCitizenCase(caseId, scrollToTimeline = false) {
  if (!currentUser || currentUser.role !== "citizen") {
    requireCitizen("citizenDashboard");
    return;
  }
  const normalizedId = String(caseId || "").trim().toUpperCase();
  const timelinePanel = $("citizenCaseTimeline");
  timelinePanel.dataset.activeCaseId = normalizedId;
  if ($("citizenCaseId")) $("citizenCaseId").value = normalizedId;
  syncActiveCitizenCard(normalizedId);
  try {
    const result = await apiGet(`/api/cases?caseId=${encodeURIComponent(normalizedId)}`);
    const caseRecord = result.cases[0];
    if (!caseRecord) {
      delete timelinePanel.dataset.activeCaseId;
      syncActiveCitizenCard("");
      timelinePanel.innerHTML = '<div class="empty-state">No case with that ID belongs to your account.</div>';
      if (scrollToTimeline) timelinePanel.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    timelinePanel.dataset.activeCaseId = caseRecord.caseId;
    renderCaseTimeline(caseRecord, "citizenCaseTimeline");
    syncActiveCitizenCard(caseRecord.caseId);
    if (scrollToTimeline) {
      timelinePanel.scrollIntoView({ behavior: "smooth", block: "start" });
      timelinePanel.classList.remove("timeline-pulse");
      void timelinePanel.offsetWidth;
      timelinePanel.classList.add("timeline-pulse");
    }
  } catch (error) {
    if (error.status === 401) {
      currentUser = null;
      if (typeof updateNav === "function") updateNav();
      requireCitizen("citizenDashboard");
      return;
    }
    timelinePanel.innerHTML = `<div class="empty-state">${escapeHTML(error.message)}</div>`;
  }
}

async function markNotificationsRead() {
  try {
    await apiPost("/api/notifications/read");
    await renderCitizenDashboard();
  } catch (error) {
    showToast(error.message);
  }
}

function initCitizenHandlers() {
  previewFile("mPhoto", "mPreview");
  previewFile("fPhoto", "fPreview");

  $("caseSearchForm").addEventListener("submit", async event => {
    event.preventDefault();
    const caseId = $("citizenCaseId").value.trim().toUpperCase();
    if (!caseId) {
      showToast("Enter a Case ID to search.");
      return;
    }
    await showCitizenCase(caseId);
  });

  $("missingForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentUser || currentUser.role !== "citizen") {
      pendingPage = "report";
      showToast("Please sign in as a citizen.");
      showPage("login");
      setLoginRole("citizen");
      return;
    }
    const photo = $("mPreview").src;
    if (!photo || $("mPreview").classList.contains("hidden")) {
      showToast("Please upload a photograph.");
      return;
    }
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Submitting report...");
    try {
      const result = await apiPost("/api/cases", {
        name: $("mName").value.trim(),
        age: $("mAge").value,
        gender: $("mGender").value,
        height: $("mHeight").value,
        weight: $("mWeight").value,
        build: $("mBuild").value,
        marks: $("mMarks").value,
        languages: $("mLanguages").value,
        photo,
        date: $("mDate").value,
        time: $("mTime").value,
        location: $("mLocation").value.trim(),
        clothing: $("mClothing").value,
        belongings: $("mBelongings").value,
        circumstances: $("mCircumstances").value,
        relation: $("mRelation").value,
        station: $("mStation").value,
        complaint: $("mComplaint").value,
        policeNotes: $("mPoliceNotes").value
      });
      event.target.reset();
      $("mPreview").classList.add("hidden");
      $("mPreview").removeAttribute("src");
      showToast(`Case ${result.caseId} submitted for police review.`);
      showPage("citizenDashboard");
      await showCitizenCase(result.caseId);
    } catch (error) {
      showToast(error.message);
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });

  $("foundForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!currentUser || currentUser.role !== "citizen") {
      pendingPage = "found";
      showToast("Please sign in as a citizen.");
      showPage("login");
      setLoginRole("citizen");
      return;
    }
    if (!$("foundForm").reportValidity()) return;
    const submitBtn = event.target.querySelector('button[type="submit"]');
    setButtonBusy(submitBtn, true, "Submitting...");
    try {
      const result = await apiPost("/api/found-reports", {
        age: $("fAge").value,
        gender: $("fGender").value,
        height: $("fHeight").value,
        clothing: $("fClothing").value.trim(),
        location: $("fLocation").value.trim(),
        dateTime: $("fDateTime").value,
        phone: $("fPhone").value.trim(),
        notes: $("fNotes").value.trim(),
        photo: $("fPreview").classList.contains("hidden") ? "" : $("fPreview").src
      });
      event.target.reset();
      $("fPreview").classList.add("hidden");
      $("fPreview").removeAttribute("src");
      showToast(`Found-person report ${result.report.reportId} saved for police review.`);
      showPage("citizenDashboard");
    } catch (error) {
      showToast(error.message);
    } finally {
      setButtonBusy(submitBtn, false);
    }
  });
}
