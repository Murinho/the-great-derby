import type { ReactNode } from "react";
import { AdminSelection } from "./admin-shell.js";
import { AuthSurface, useSession } from "./lib/auth.js";
function AdminWorkspace({ logout }: { logout: ReactNode }) {
  const session = useSession();
  return session.data?.kind === "account" && session.data.role === "admin" ? (
    <AdminSelection
      key={session.data.accountId}
      actor={session.data.accountId}
      logout={logout}
    />
  ) : null;
}
export default function Admin() {
  return (
    <AuthSurface mode="admin">
      {(logout) => <AdminWorkspace logout={logout} />}
    </AuthSurface>
  );
}
