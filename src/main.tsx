import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { tauriApi } from "./services/tauriApi";
import { flushWorkspace, loadWorkspace } from "./services/workspace";
import { watchStartupLayout } from "./services/startupLayout";

const data = tauriApi.getUserData().catch(() => undefined);
window.addEventListener("pagehide", () => { void flushWorkspace().catch(console.error); });

void data.then((initialData) => {
  loadWorkspace(initialData?.workspace);
  const root = document.getElementById("root")!;
  watchStartupLayout(root);
  createRoot(root).render(
    <StrictMode><App initialData={initialData} /></StrictMode>,
  );
});
