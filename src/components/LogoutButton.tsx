"use client";

export default function LogoutButton({ staff = false }: { staff?: boolean }) {
  return (
    <button
      className="btn ghost small"
      onClick={async () => {
        await fetch(staff ? "/api/staff/login" : "/api/logout", { method: staff ? "DELETE" : "POST" });
        window.location.href = staff ? "/staff" : "/login";
      }}
    >
      LOG OUT
    </button>
  );
}
