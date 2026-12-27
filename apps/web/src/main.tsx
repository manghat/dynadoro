import { RouterProvider, createRouter } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import "@dynadoro/ui/globals.css";
import { routeTree } from "./routeTree.gen";

const router = createRouter({ routeTree, basepath: "/app", defaultPreload: "intent" });
declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}
createRoot(document.getElementById("app")!).render(<RouterProvider router={router} />);
