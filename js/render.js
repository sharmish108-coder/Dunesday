const TONE_CLASSES = Object.freeze({
  teal: "text-[#0A5C5E]",
  amber: "text-[#B57B1B]",
  orange: "text-[#C84B11]",
});

export function setLiveSummary(document, prefix, body, tone = "teal") {
  const element = document.getElementById("liveSummaryBar");
  if (!element) return;
  const strong = document.createElement("strong");
  strong.className = TONE_CLASSES[tone] ?? TONE_CLASSES.teal;
  strong.textContent = prefix;
  element.replaceChildren(strong, document.createTextNode(` ${body}`));
}

export function updateScenarioPill(document, label, tone = "teal") {
  const element = document.getElementById("scenarioPill");
  element.textContent = label;
  element.className = tone === "orange"
    ? "rounded-full bg-[#FDF0EA] px-3 py-1 text-[11px] font-bold text-[#C84B11]"
    : tone === "amber"
      ? "rounded-full bg-[#FDF6E6] px-3 py-1 text-[11px] font-bold text-[#B57B1B]"
      : "rounded-full bg-[#E8F4F3] px-3 py-1 text-[11px] font-bold text-[#0A5C5E]";
}

export function escapeHtml(value) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value).replace(/[&<>"']/g, character => entities[character]);
}

export function createAlertRenderer({ document, getLogs, renderAlertSeverityChart }) {
  function renderAlertCenter() {
    const logs = getLogs();
    const total = logs.length;
    const unread = logs.filter(item => !item.acknowledged && item.severity !== "INFO").length;
    const critical = logs.filter(item => item.severity === "CRITICAL").length;
    const warnings = logs.filter(item => item.severity === "WARN").length;
    document.getElementById("alertTotalCount").textContent = String(total);
    document.getElementById("alertUnreadCount").textContent = String(unread);
    document.getElementById("alertCriticalCount").textContent = String(critical);
    document.getElementById("alertWarningCount").textContent = String(warnings);
    renderAlertSeverityChart();

    const query = document.getElementById("alertSearch").value.trim().toLowerCase();
    const severity = document.getElementById("alertSeverityFilter").value;
    const visible = logs.filter(item =>
      (severity === "ALL" || item.severity === severity) &&
      (!query || `${item.severity} ${item.ts} ${item.message}`.toLowerCase().includes(query))
    );
    document.getElementById("alertResultsLabel").textContent =
      `Showing ${visible.length} of ${total} events · ${unread} need review`;
    const list = document.getElementById("alertCenterList");
    if (!visible.length) {
      list.innerHTML = `<p class="rounded-xl border border-dashed border-[#DFDBD2] p-6 text-center text-sm text-[#415457]">${total ? "No events match these filters." : "No events yet. Run a scenario to populate the timeline."}</p>`;
      return;
    }

    list.innerHTML = visible.map(item => {
      const severity = {
        CRITICAL: { row: "border-l-4 border-l-[#DC2626] bg-[#FEF2F2] border-[#FECACA]", badge: "bg-[#DC2626] text-white", label: "HIGH" },
        WARN:     { row: "border-l-4 border-l-[#D97706] bg-[#FFFBEB] border-[#FDE68A]", badge: "bg-[#B45309] text-white", label: "WATCH" },
        FILTERED: { row: "border-l-4 border-l-[#2563EB] bg-[#EFF6FF] border-[#BFDBFE]", badge: "bg-[#2563EB] text-white", label: "FILTERED" },
        INFO:     { row: "border-l-4 border-l-[#0F766E] bg-[#F0FDFA] border-[#99F6E4]", badge: "bg-[#0F766E] text-white", label: "INFO" },
      }[item.severity] || { row: "border-l-4 border-l-[#6B7280] bg-white border-[#E5E7EB]", badge: "bg-[#4B5563] text-white", label: item.severity };
      const status = item.acknowledged ? "Reviewed" : "Acknowledge";
      return `
        <article class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${severity.row}">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-wide">
              <span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold ${severity.badge}">${escapeHtml(severity.label)}</span>
              <time class="font-mono font-medium normal-case text-[#4B5563]">${escapeHtml(item.ts)}</time>
              ${item.acknowledged ? '<span class="rounded-full bg-white/90 px-2 py-0.5 text-[#166534] normal-case">Reviewed</span>' : '<span class="rounded-full bg-white/90 px-2 py-0.5 text-[#92400E] normal-case">Needs review</span>'}
            </div>
            <p class="mt-1.5 break-words text-sm font-medium leading-relaxed text-[#1F2937]">${escapeHtml(item.message)}</p>
          </div>
          <button type="button" class="btn rounded-lg border border-[#0A5C5E]/40 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0A5C5E] hover:bg-[#F0FDFA]" data-alert-id="${item.id}" ${item.acknowledged ? "disabled" : ""}>
            ${status}
          </button>
        </article>
      `;
    }).join("");
  }

  function renderLog() {
    const logs = getLogs();
    const feed = document.getElementById("alertFeed");
    if (!logs.length) {
      feed.innerHTML = `<div class="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-4 text-center text-sm font-medium text-[#374151]">No events logged yet. Inject a scenario above to test alerts.</div>`;
      renderAlertCenter();
      return;
    }
    feed.innerHTML = logs.map(item => {
      const severity = {
        CRITICAL: { row: "border-l-4 border-l-[#DC2626] border-[#FECACA] bg-[#FEF2F2]", badge: "bg-[#DC2626] text-white", label: "HIGH" },
        WARN:     { row: "border-l-4 border-l-[#D97706] border-[#FDE68A] bg-[#FFFBEB]", badge: "bg-[#B45309] text-white", label: "WATCH" },
        FILTERED: { row: "border-l-4 border-l-[#2563EB] border-[#BFDBFE] bg-[#EFF6FF]", badge: "bg-[#2563EB] text-white", label: "FILTERED" },
        INFO:     { row: "border-l-4 border-l-[#0F766E] border-[#99F6E4] bg-[#F0FDFA]", badge: "bg-[#0F766E] text-white", label: "INFO" },
      }[item.severity] || { row: "border-l-4 border-l-[#6B7280] border-[#E5E7EB] bg-white", badge: "bg-[#4B5563] text-white", label: item.severity };
      return `
        <div class="rounded-xl border px-3 py-2.5 ${severity.row}">
          <div class="flex items-center justify-between gap-2">
            <span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${severity.badge}">${escapeHtml(severity.label)}</span>
            <span class="shrink-0 font-mono text-[11px] font-medium text-[#4B5563]">${escapeHtml(item.ts)}</span>
          </div>
          <p class="mt-1.5 text-xs font-medium leading-snug text-[#1F2937]">${escapeHtml(item.message)}</p>
        </div>
      `;
    }).join("");
    renderAlertCenter();
  }

  return { renderAlertCenter, renderLog };
}
