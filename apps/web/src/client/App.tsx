import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect } from "react";
import { Home } from "./pages/Home.tsx";
import { Investments } from "./pages/Investments.tsx";
import { Monthly } from "./pages/Monthly.tsx";
import { useRoute } from "./router.ts";
import { Shell } from "./Shell.tsx";

export function App() {
  const route = useRoute();
  useEffect(() => {
    document.title = `${route.label} | asset-dashboard`;
  }, [route]);

  return (
    <Tooltip.Provider>
      <Shell current={route}>
        {route.page === "home" && <Home />}
        {route.page === "monthly" && <Monthly />}
        {route.page === "investments" && <Investments />}
      </Shell>
    </Tooltip.Provider>
  );
}
