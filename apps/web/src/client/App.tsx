import { Tooltip } from "@base-ui/react/tooltip";
import { useEffect } from "react";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { BalanceSheet } from "./pages/BalanceSheet.tsx";
import { Home } from "./pages/Home.tsx";
import { Investments } from "./pages/Investments.tsx";
import { Monthly } from "./pages/Monthly.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { Transactions } from "./pages/Transactions.tsx";
import { useRoute } from "./router.ts";
import { Shell } from "./Shell.tsx";

export function App() {
  const route = useRoute();
  useEffect(() => {
    document.title = `${route.label} | asset-dashboard`;
  }, [route]);

  return (
    <ErrorBoundary key={route.path}>
      <Tooltip.Provider>
        <Shell current={route}>
          {route.page === "home" && <Home />}
          {route.page === "monthly" && <Monthly />}
          {route.page === "transactions" && <Transactions />}
          {route.page === "investments" && <Investments />}
          {route.page === "balance-sheet" && <BalanceSheet />}
          {route.page === "settings" && <SettingsPage />}
        </Shell>
      </Tooltip.Provider>
    </ErrorBoundary>
  );
}
