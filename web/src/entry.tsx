import { createRoot } from "react-dom/client";
import { App } from "./main";
import "./workspace.css";
import "./ledger.css";
createRoot(document.getElementById("root")!).render(<App />);
