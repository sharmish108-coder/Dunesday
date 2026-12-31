export function activateView(activePage, {
  tabs,
  views,
  mapIntro,
  drawMap,
  renderAnalytics,
  renderAlertCenter,
  renderOperations,
}) {
  if (!Object.hasOwn(views, activePage)) throw new RangeError(`Unknown DUNEWATCH view: ${activePage}`);
  mapIntro.forEach(section => section.classList.toggle("hidden", activePage !== "map"));
  Object.entries(views).forEach(([name, view]) => {
    const active = name === activePage;
    view.classList.toggle("hidden", !active);
    tabs[name].className = active
      ? "btn rounded-lg bg-[#0A5C5E] px-3 py-1.5 text-xs font-semibold text-white"
      : "btn rounded-lg px-3 py-1.5 text-xs font-semibold text-[#415457] hover:bg-[#FAF7F1]";
    if (active) tabs[name].setAttribute("aria-current", "page");
    else tabs[name].removeAttribute("aria-current");
  });
  if (activePage === "map") drawMap();
  if (activePage === "analytics") renderAnalytics();
  if (activePage === "alerts") renderAlertCenter();
  if (activePage === "operations") renderOperations();
}
