import { invoke } from "@tauri-apps/api/core";
import { getWorkspace, setWorkspace } from "./workspace";

const BLOCKS = "[data-focus-key], .home-featured-frame, h1, h2, .glass-panel";

export function watchStartupLayout(root: HTMLElement) {
  let timer = 0;
  let readySince: number | undefined;
  let starting = true;
  let savedLayout = JSON.stringify(getWorkspace("startup.layout", null));

  function update() {
    const view = root.querySelector<HTMLElement>("[data-startup-route]");
    const route = view?.dataset.startupRoute;
    if (!view || !route || view.querySelector('[data-startup-loading="true"]')) return;

    const targetScroll = getWorkspace("scroll:" + route, 0);
    readySince ??= performance.now();
    if (starting && root.scrollTop < targetScroll - 1 && performance.now() - readySince < 2500) {
      schedule();
      return;
    }

    if (starting) {
      starting = false;
      void invoke("finish_startup_window").catch(console.error).finally(() => {
        delete document.documentElement.dataset.vsmovStarting;
      });
    }

    // A player replaces the catalog temporarily. Store the catalog's layout for the next launch.
    if (!root.querySelector("header")) return;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const sidebar = root.querySelector("aside")?.getBoundingClientRect().right ?? 0;
    const blocks = Array.from(view.querySelectorAll<HTMLElement>(BLOCKS)).flatMap((element) => {
      const bounds = element.getBoundingClientRect();
      const left = Math.max(sidebar, bounds.left);
      const top = Math.max(56, bounds.top);
      const right = Math.min(width, bounds.right);
      const bottom = Math.min(height, bounds.bottom);
      if (right - left < 8 || bottom - top < 6) return [];
      const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
      return [[left, top, right, bottom, radius].map(Math.round)];
    }).slice(0, 96);

    const layout = { route, width, height, blocks };
    const serialized = JSON.stringify(layout);
    if (serialized !== savedLayout) {
      savedLayout = serialized;
      setWorkspace("startup.layout", layout);
    }
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(update, starting ? 30 : 140);
  }

  new MutationObserver(schedule).observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["data-startup-loading", "data-startup-route"],
  });
  root.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  schedule();
}
