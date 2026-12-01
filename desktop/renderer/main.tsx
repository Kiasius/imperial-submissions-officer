import React from "react";
import { createRoot } from "react-dom/client";
import { TrackerApp } from "../../app/tracker-app";
import "../../app/globals.css";

document.documentElement.classList.add("desktop-shell");
createRoot(document.getElementById("root")!).render(<React.StrictMode><TrackerApp /></React.StrictMode>);
