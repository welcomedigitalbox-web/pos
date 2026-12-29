"use client";

import { useEffect } from "react";
import { useAuth } from "../auth-context";
import { hasPermission } from "../permissions";

const URL = "https://finance.edubabyhouse.store/financial-reports";

// The reports live in the Finance app. This page only checks the menu permission
// and forwards; Finance asks for its own login.
export default function FinanceReportsLink() {
  const { profile } = useAuth();
  const ok = !!profile && hasPermission(profile, "finance-reports");
  useEffect(() => {
    if (ok) window.location.replace(URL);
  }, [ok]);
  return (
    <div className="mx-auto max-w-md px-6 py-16 text-center text-sm text-gray-500">
      {profile && !ok ? "No access." : "Opening Finance..."}
      {ok && <div className="mt-3"><a className="text-orange-600 underline" href={URL}>Open now</a></div>}
    </div>
  );
}
