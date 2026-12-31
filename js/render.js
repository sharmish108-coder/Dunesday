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
      const tone = item.severity === "CRITICAL" ? "border-[#C84B11]/40 bg-[#FDF0EA]"
        : item.severity === "WARN" ? "border-[#C68B2C]/40 bg-[#FDF6E6]"
        : item.severity === "FILTERED" ? "border-[#38A9E8]/40 bg-[#E6F0F7]"
        : "border-[#0A5C5E]/30 bg-[#E8F4F3]";
      const status = item.acknowledged ? "Reviewed" : "Acknowledge";
      return `
        <article class="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 ${tone}">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wide">
              <span>${escapeHtml(item.severity)}</span>
              <time class="font-mono font-medium normal-case">${escapeHtml(item.ts)}</time>
              ${item.acknowledged ? '<span class="rounded-full bg-white/80 px-2 py-0.5">Reviewed</span>' : '<span class="rounded-full bg-white/80 px-2 py-0.5">Needs review</span>'}
            </div>
            <p class="mt-1 break-words text-xs font-medium leading-relaxed text-[#0B1E21]">${escapeHtml(item.message)}</p>
          </div>
          <button type="button" class="btn rounded-lg border border-[#0A5C5E]/30 bg-white px-3 py-1.5 text-[10px] font-bold text-[#0A5C5E]" data-alert-id="${item.id}" ${item.acknowledged ? "disabled" : ""}>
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
      feed.innerHTML = `<div class="rounded-xl border border-dashed border-[#DFDBD2] p-4 text-center text-xs text-[#415457]">No events logged yet. Inject a scenario above to test alerts.</div>`;
      renderAlertCenter();
      return;
    }
    feed.innerHTML = logs.map(item => {
      const tone = item.severity === "CRITICAL"
        ? "border-[#C84B11]/40 bg-[#FDF0EA] text-[#8E3208]"
        : item.severity === "FILTERED"
          ? "border-[#C68B2C]/40 bg-[#FDF6E6] text-[#7A5110]"
          : item.severity === "WARN"
            ? "border-[#415457]/30 bg-[#F5F2EC] text-[#0B1E21]"
            : "border-[#0A5C5E]/30 bg-[#E8F4F3] text-[#0A5C5E]";
      return `
        <div class="rounded-xl border px-3 py-2 ${tone}">
          <div class="flex items-center justify-between text-[10px] font-bold uppercase">
            <span>${escapeHtml(item.severity)}</span>
            <span class="font-mono opacity-80">${escapeHtml(item.ts)}</span>
          </div>
          <p class="mt-0.5 text-[11px] font-medium leading-snug text-[#0B1E21]">${escapeHtml(item.message)}</p>
        </div>
      `;
    }).join("");
    renderAlertCenter();
  }

  return { renderAlertCenter, renderLog };
}
