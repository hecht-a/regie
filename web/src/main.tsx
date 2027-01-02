import "./importSettings";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/base.css";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import "./style.css";
import { App } from "./App";
import { setupConnection } from "./connection";
import { setupKeyboard } from "./keyboard";

const root = document.getElementById("root");
if (!root) throw new Error("élément #root introuvable");
createRoot(root).render(<StrictMode><App /></StrictMode>);
setupKeyboard();
setupConnection();
