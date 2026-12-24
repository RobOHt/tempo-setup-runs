import "@fontsource-variable/instrument-sans/standard.css";
import "@fontsource-variable/geist-mono";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
